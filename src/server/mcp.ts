import type { D1Database } from "@cloudflare/workers-types/index";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { authenticateToken, type McpProfile } from "./agent";
import { categoryKey } from "./category";
import { periodBounds, type Period } from "./channel-commands";

const SERVER_VERSION = "1.0.0";

const INSTRUCTIONS = [
  "Rekap records household spending for one profile.",
  "Call list_categories before adding expenses, and use the category descriptions to classify each item.",
  "Amounts are positive whole rupiah. Dates use Asia/Jakarta and the format YYYY-MM-DD; omit date to use today.",
  "When the user sends a receipt image, read every line item and call add_expenses once with one expense per line. Use the receipt date for all lines. Do not add a separate line for the receipt total.",
  "If a receipt line is unclear, ask the user. If a discount or tax makes the lines differ from the printed total, adjust the affected line or mention the difference. Do not create a negative expense.",
  "Use search_expenses for questions such as when an item was last bought. Use spending_summary for totals over a period.",
  "If no category fits, do not invent one. Ask the user to add it on the Rekap website.",
  "After a successful write, confirm the saved count and total to the user.",
].join(" ");

const periodValues = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "all",
] as const;

const periodSchema = z
  .enum(periodValues)
  .optional()
  .describe("Period in Asia/Jakarta. Defaults to this_month.");

const expenseSchema = z.object({
  amount: z
    .number()
    .int()
    .positive()
    .describe("Positive amount in whole rupiah, without separators."),
  item: z.string().min(1).max(200).describe("What was bought."),
  category: z
    .string()
    .min(1)
    .max(100)
    .describe("Active category name from list_categories."),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Date in Asia/Jakarta as YYYY-MM-DD. Defaults to today."),
});

const addExpensesSchema = z.object({
  expenses: z
    .array(expenseSchema)
    .min(1)
    .max(100)
    .describe("One row per receipt line, 1 to 100 rows."),
});

const searchSchema = z.object({
  query: z
    .string()
    .max(100)
    .optional()
    .describe("Text to find in the item name, case-insensitive. Omit to list all expenses."),
  period: periodSchema,
  category: z.string().max(100).optional().describe("Optional active category name."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Maximum rows to return. Defaults to 10."),
  order: z.enum(["newest", "oldest"]).optional().describe("Sort order. Defaults to newest."),
});

const summarySchema = z.object({
  query: z
    .string()
    .max(100)
    .optional()
    .describe("Optional text to match in item names. The total includes only matching lines."),
  period: periodSchema,
  category: z.string().max(100).optional().describe("Optional active category name."),
  group_by: z
    .enum(["none", "category"])
    .optional()
    .describe("Group totals by category, or return one total. Defaults to none."),
});

type Params = Record<string, unknown>;
type ToolResult = { value: unknown; isError: boolean };
type CategoryRow = { id: string; name: string; name_key: string; description: string | null };
type ExpenseRow = {
  id: string;
  amount: number;
  item: string;
  category: string;
  categoryId: string;
  date: string;
  occurredAt: number;
};
type PeriodName = (typeof periodValues)[number];
type ExpenseMatch = {
  id: string;
  item: string;
  amount: number;
  occurred_at: number;
  category: string;
};

const DEDUPE_WINDOW = 15 * 60 * 1000;
const DEDUPE_RETENTION = 24 * 60 * 60 * 1000;

const toolError = (error: string, categories?: string[]): ToolResult => ({
  value: categories ? { error, categories } : { error },
  isError: true,
});

function toolResponse(result: ToolResult) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(result.value) }],
    isError: result.isError,
  };
}

function jakartaDate(time = Date.now()): string {
  return new Date(time + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

async function requestHash(profile: McpProfile, tool: string, args: Params): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${profile.id}\n${tool}\n${canonical(args)}`),
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function replayRequest(
  db: D1Database,
  profileId: string,
  hash: string,
  now: number,
): Promise<ToolResult | null> {
  const row = await db
    .prepare(
      "SELECT response FROM mcp_requests WHERE profile_id = ? AND request_hash = ? AND created_at > ?",
    )
    .bind(profileId, hash, now - DEDUPE_WINDOW)
    .first<{ response: string }>();
  return row ? (JSON.parse(row.response) as ToolResult) : null;
}

function normalizedPeriod(value: unknown): PeriodName {
  const periods: PeriodName[] = [
    "today",
    "yesterday",
    "this_week",
    "last_week",
    "this_month",
    "last_month",
    "all",
  ];
  return typeof value === "string" && periods.includes(value as PeriodName)
    ? (value as PeriodName)
    : "this_month";
}

function periodRange(period: PeriodName): { start: number | null; end: number | null } {
  if (period === "all") return { start: null, end: null };
  const selected: Record<Exclude<PeriodName, "all">, { period: Period; previous: boolean }> = {
    today: { period: "daily", previous: false },
    yesterday: { period: "daily", previous: true },
    this_week: { period: "weekly", previous: false },
    last_week: { period: "weekly", previous: true },
    this_month: { period: "monthly", previous: false },
    last_month: { period: "monthly", previous: true },
  };
  const [start, end] = periodBounds(Date.now(), selected[period].period, selected[period].previous);
  return { start, end };
}

function rangeLabels(range: { start: number | null; end: number | null }) {
  return {
    start: range.start === null ? null : jakartaDate(range.start),
    end: range.end === null ? null : jakartaDate(range.end - 1),
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function filters(
  profile: McpProfile,
  values: Params,
  range: { start: number | null; end: number | null },
) {
  const query = typeof values.query === "string" ? values.query.trim() : "";
  const category = typeof values.category === "string" ? values.category.trim() : "";
  const where = ["e.profile_id = ?"];
  const binds: Array<string | number> = [profile.id];
  if (range.start !== null) {
    where.push("e.occurred_at >= ?");
    binds.push(range.start);
  }
  if (range.end !== null) {
    where.push("e.occurred_at < ?");
    binds.push(range.end);
  }
  if (query) {
    where.push("LOWER(e.item) LIKE LOWER(?) ESCAPE '\\'");
    binds.push(`%${escapeLike(query)}%`);
  }
  if (category) {
    where.push("c.name_key = ?");
    binds.push(categoryKey(category));
  }
  return { where, binds, query, category };
}

function parseExpense(row: Params): ExpenseRow | string {
  const amount = row.amount;
  const item = typeof row.item === "string" ? row.item.trim() : "";
  const category = typeof row.category === "string" ? row.category.trim() : "";
  const date = row.date === undefined ? jakartaDate() : typeof row.date === "string" ? row.date.trim() : "";
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0)
    return "amount must be a positive whole rupiah integer.";
  if (!item || item.length > 200) return "item must be 1 to 200 characters.";
  if (!category || category.length > 100) return "category must be 1 to 100 characters.";
  const occurredAt = Date.parse(`${date}T12:00:00+07:00`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(occurredAt) ||
    new Date(occurredAt + 7 * 3600000).toISOString().slice(0, 10) !== date
  )
    return "date must be a valid YYYY-MM-DD date.";
  return { id: "", amount, item, category, categoryId: "", date, occurredAt };
}

async function listCategories(db: D1Database, profile: McpProfile): Promise<ToolResult> {
  const rows = await db
    .prepare(
      "SELECT name, description FROM categories WHERE profile_id = ? AND archived = 0 ORDER BY name",
    )
    .bind(profile.id)
    .all<{ name: string; description: string | null }>();
  return {
    value: {
      profile: profile.name,
      categories: rows.results.map((row) => ({
        name: row.name,
        description: row.description,
      })),
    },
    isError: false,
  };
}

async function addExpenses(
  db: D1Database,
  profile: McpProfile,
  tool: "add_expense" | "add_expenses",
  values: Params,
): Promise<ToolResult> {
  const now = Date.now();
  const hash = await requestHash(profile, tool, values);
  const replay = await replayRequest(db, profile.id, hash, now);
  if (replay) return replay;
  if (
    !Array.isArray(values.expenses) ||
    values.expenses.length < 1 ||
    values.expenses.length > 100
  )
    return toolError("expenses must contain between 1 and 100 rows.");
  const rows: ExpenseRow[] = [];
  for (const value of values.expenses) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return toolError("Each expense must be an object.");
    const parsed = parseExpense(value as Params);
    if (typeof parsed === "string") return toolError(parsed);
    rows.push(parsed);
  }
  const categories = (
    await db
      .prepare("SELECT id, name, name_key, description FROM categories WHERE profile_id = ? AND archived = 0")
      .bind(profile.id)
      .all<CategoryRow>()
  ).results;
  const byKey = new Map(categories.map((category) => [category.name_key, category]));
  const missing = Array.from(
    new Set(rows.filter((row) => !byKey.has(categoryKey(row.category))).map((row) => row.category)),
  );
  if (missing.length)
    return toolError(
      `Unknown category: ${missing.join(", ")}. Use an active category from list_categories.`,
      categories.map((category) => category.name),
    );
  const createdAt = now;
  for (const row of rows) {
    const category = byKey.get(categoryKey(row.category))!;
    row.id = crypto.randomUUID();
    row.category = category.name;
    row.categoryId = category.id;
  }
  const result: ToolResult = {
    value: {
      ok: true,
      profile: profile.name,
      count: rows.length,
      total: rows.reduce((sum, row) => sum + row.amount, 0),
      expenses: rows.map((row) => ({
        id: row.id,
        item: row.item,
        amount: row.amount,
        category: row.category,
        date: row.date,
      })),
    },
    isError: false,
  };
  try {
    await db.batch([
      db
        .prepare("DELETE FROM mcp_requests WHERE created_at < ?")
        .bind(now - DEDUPE_RETENTION),
      ...rows.map((row) =>
        db
          .prepare(
            "INSERT INTO expenses (id, profile_id, category_id, amount, item, occurred_at, source, reporter_name, created_at) VALUES (?, ?, ?, ?, ?, ?, 'mcp', ?, ?)",
          )
          .bind(
            row.id,
            profile.id,
            row.categoryId,
            row.amount,
            row.item,
            row.occurredAt,
            profile.tokenName,
            createdAt,
          ),
      ),
      db
        .prepare(
          "INSERT INTO mcp_requests (id, profile_id, request_hash, response, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(crypto.randomUUID(), profile.id, hash, JSON.stringify(result), createdAt),
    ]);
  } catch (error) {
    if (String(error).includes("spending limit exceeded"))
      return toolError("The profile total would exceed the supported spending limit.");
    if (String(error).includes("UNIQUE constraint failed")) {
      const stored = await replayRequest(db, profile.id, hash, now);
      if (stored) return stored;
    }
    throw error;
  }
  return result;
}

async function searchExpenses(
  db: D1Database,
  profile: McpProfile,
  values: Params,
): Promise<ToolResult> {
  const query = typeof values.query === "string" ? values.query.trim() : "";
  const category = typeof values.category === "string" ? values.category.trim() : "";
  if (query.length > 100) return toolError("query must be at most 100 characters.");
  if (category.length > 100) return toolError("category must be at most 100 characters.");
  const limit = values.limit === undefined ? 10 : values.limit;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50)
    return toolError("limit must be an integer from 1 to 50.");
  if (values.order !== undefined && values.order !== "newest" && values.order !== "oldest")
    return toolError("order must be newest or oldest.");
  const order = values.order === "oldest" ? "ASC" : "DESC";
  const period = normalizedPeriod(values.period);
  const range = periodRange(period);
  const { where, binds } = filters(profile, values, range);
  const rows = await db
    .prepare(
      `SELECT e.id, e.item, e.amount, e.occurred_at, c.name AS category FROM expenses e JOIN categories c ON c.id = e.category_id WHERE ${where.join(" AND ")} ORDER BY e.occurred_at ${order}, e.created_at ${order} LIMIT ?`,
    )
    .bind(...binds, limit + 1)
    .all<ExpenseMatch>();
  const truncated = rows.results.length > limit;
  const found = truncated ? rows.results.slice(0, limit) : rows.results;
  return {
    value: {
      profile: profile.name,
      period,
      ...rangeLabels(range),
      query: query || null,
      category: category || null,
      count: found.length,
      truncated,
      expenses: found.map((row) => ({
        id: row.id,
        date: jakartaDate(row.occurred_at),
        item: row.item,
        amount: row.amount,
        category: row.category,
      })),
    },
    isError: false,
  };
}

async function spendingSummary(
  db: D1Database,
  profile: McpProfile,
  values: Params,
): Promise<ToolResult> {
  const query = typeof values.query === "string" ? values.query.trim() : "";
  const category = typeof values.category === "string" ? values.category.trim() : "";
  if (query.length > 100) return toolError("query must be at most 100 characters.");
  if (category.length > 100) return toolError("category must be at most 100 characters.");
  if (values.group_by !== undefined && values.group_by !== "none" && values.group_by !== "category")
    return toolError("group_by must be none or category.");
  const groupBy = values.group_by === "category" ? "category" : "none";
  const period = normalizedPeriod(values.period);
  const range = periodRange(period);
  const { where, binds } = filters(profile, values, range);
  const base = {
    profile: profile.name,
    period,
    ...rangeLabels(range),
    query: query || null,
    category: category || null,
  };
  if (groupBy === "category") {
    const rows = await db
      .prepare(
        `SELECT c.name AS category, SUM(e.amount) AS total, COUNT(*) AS count FROM expenses e JOIN categories c ON c.id = e.category_id WHERE ${where.join(" AND ")} GROUP BY c.name ORDER BY total DESC`,
      )
      .bind(...binds)
      .all<{ category: string; total: number; count: number }>();
    return {
      value: {
        ...base,
        total: rows.results.reduce((sum, row) => sum + row.total, 0),
        count: rows.results.reduce((sum, row) => sum + row.count, 0),
        groups: rows.results,
      },
      isError: false,
    };
  }
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(e.amount), 0) AS total, COUNT(*) AS count FROM expenses e JOIN categories c ON c.id = e.category_id WHERE ${where.join(" AND ")}`,
    )
    .bind(...binds)
    .first<{ total: number; count: number }>();
  return {
    value: { ...base, total: row?.total ?? 0, count: row?.count ?? 0 },
    isError: false,
  };
}


function createServer(db: D1Database, profile: McpProfile): McpServer {
  const server = new McpServer(
    { name: "rekap", version: SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions: INSTRUCTIONS,
      maxToolInputElements: 10_000,
    },
  );

  server.registerTool(
    "list_categories",
    {
      title: "List spending categories",
      description:
        "List active categories for the connected Rekap profile with their descriptions. Call this before adding expenses.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => toolResponse(await listCategories(db, profile)),
  );

  server.registerTool(
    "add_expense",
    {
      title: "Add one expense",
      description:
        "Record one expense. The category must match an active category name, case-insensitive. The date defaults to today in Asia/Jakarta.",
      inputSchema: expenseSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) =>
      toolResponse(await addExpenses(db, profile, "add_expense", { expenses: [args] })),
  );

  server.registerTool(
    "add_expenses",
    {
      title: "Add many expenses",
      description:
        "Record 1 to 100 expenses in one atomic call. Use this for a receipt and send one row per line item. If one category is missing, nothing is saved.",
      inputSchema: addExpensesSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) => toolResponse(await addExpenses(db, profile, "add_expenses", args)),
  );

  server.registerTool(
    "search_expenses",
    {
      title: "Search expenses",
      description:
        "Find expenses by item text and period. Use this for questions such as when an item was last bought, or what was bought in a period.",
      inputSchema: searchSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args) => toolResponse(await searchExpenses(db, profile, args)),
  );

  server.registerTool(
    "spending_summary",
    {
      title: "Summarize spending",
      description:
        "Sum expenses for a period, optionally filtered by item text or category, and optionally grouped by category. Matching lines are summed individually.",
      inputSchema: summarySchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args) => toolResponse(await spendingSummary(db, profile, args)),
  );

  return server;
}

export async function mcp(request: Request, db: D1Database): Promise<Response> {
  const authorization = request.headers.get("Authorization") ?? "";
  const profile = await authenticateToken(db, authorization);
  if (!profile)
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  if (profile.archived)
    return Response.json({ error: "Profil ini sudah diarsipkan." }, { status: 403 });

  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  const handler = createMcpHandler(() => createServer(db, profile), {
    legacy: "stateless",
  });

  return handler.fetch(request, {
    authInfo: {
      token,
      clientId: profile.id,
      scopes: [],
      extra: { profileName: profile.name, tokenName: profile.tokenName },
    },
  });
}
