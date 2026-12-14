import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { agent } from "./agent";
import { mcp } from "./mcp";
import { spending } from "./spending";

class Statement {
  private values: SQLInputValue[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...values: SQLInputValue[]) {
    const statement = new Statement(this.db, this.sql);
    statement.values = values;
    return statement;
  }
  async first() {
    return this.db.prepare(this.sql).get(...this.values) ?? null;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.values) };
  }
  runSync() {
    const result = this.db.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(result.changes) } };
  }
  async run() {
    return this.runSync();
  }
}

class TestD1 {
  db = new DatabaseSync(":memory:");
  constructor() {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(readFileSync(new URL("../../migrations/0001_spending.sql", import.meta.url), "utf8"));
    this.db.exec(readFileSync(new URL("../../migrations/0003_reporter.sql", import.meta.url), "utf8"));
    this.db.exec(readFileSync(new URL("../../migrations/0004_channels.sql", import.meta.url), "utf8"));
    this.db.exec(readFileSync(new URL("../../migrations/0005_channel_actions.sql", import.meta.url), "utf8"));
    this.db.exec(readFileSync(new URL("../../migrations/0007_agent.sql", import.meta.url), "utf8"));
  }
  prepare(sql: string) { return new Statement(this.db, sql); }
  async batch(statements: Statement[]) {
    this.db.exec("BEGIN");
    try {
      const result = statements.map((statement) => statement.runSync());
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

async function setup() {
  const db = new TestD1();
  const profileResponse = await spending(new Request("https://rekap.example/api/data", {
    method: "POST",
    body: JSON.stringify({ action: "createProfile", name: "Rumah" }),
  }), db as unknown as D1Database);
  const { id: profileId } = await profileResponse.json() as { id: string };
  const tokenResponse = await agent(new Request("https://rekap.example/api/agent", {
    method: "POST",
    body: JSON.stringify({ action: "createToken", profileId, name: "Agen dapur" }),
  }), db as unknown as D1Database, "https://rekap.example");
  const { token } = await tokenResponse.json() as { token: string };
  return { db, profileId, token };
}

function callMcp(db: TestD1, token: string | null, body: object) {
  return mcp(new Request("https://rekap.example/api/mcp", {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  }), db as unknown as D1Database);
}

type ToolContent = { type: string; text?: string };

function resultValue(result: { content: ToolContent[]; isError?: boolean }) {
  const block = result.content[0];
  if (!block || block.type !== "text" || typeof block.text !== "string")
    throw new Error("Expected a text tool result.");
  let value: any;
  try {
    value = JSON.parse(block.text);
  } catch {
    value = { error: block.text };
  }
  return { ...result, value };
}

async function connectClient(db: TestD1, token: string, mode: "auto" | "legacy" = "auto") {
  const transport = new StreamableHTTPClientTransport(
    new URL("https://rekap.example/api/mcp"),
    {
      fetch: (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set("Authorization", `Bearer ${token}`);
        return mcp(new Request(url, { ...init, headers }), db as unknown as D1Database);
      },
    },
  );
  const client = new Client(
    { name: "test-harness", version: "1.0.0" },
    { versionNegotiation: { mode } },
  );
  await client.connect(transport);
  return client;
}

it("serves the tools and records expenses through the official client", async () => {
  const { db, profileId, token } = await setup();
  expect((await callMcp(db, null, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(401);
  const client = await connectClient(db, token);
  expect(client.getServerVersion()?.name).toBe("rekap");
  expect(client.getInstructions()).toContain("list_categories");

  const tools = await client.listTools();
  expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
    "add_expense",
    "add_expenses",
    "list_categories",
    "search_expenses",
    "spending_summary",
  ]);

  const listed = resultValue(await client.callTool({ name: "list_categories", arguments: {} }));
  expect(listed.isError).toBe(false);
  expect(listed.value.profile).toBe("Rumah");
  expect(listed.value.categories).toHaveLength(4);
  expect(listed.value.categories).toEqual(
    expect.arrayContaining([
      {
        name: "makan",
        description: "Makanan dan minuman, termasuk warung, restoran, kafe, dan bahan masakan.",
      },
    ]),
  );

  const singleArgs = {
    amount: 25000,
    item: "Nasi goreng",
    category: "MAKAN",
    date: "2026-12-14",
  };
  const single = resultValue(await client.callTool({ name: "add_expense", arguments: singleArgs }));
  expect(single.isError).toBe(false);
  expect(single.value).toMatchObject({
    count: 1,
    total: 25000,
    expenses: [{ item: "Nasi goreng", category: "makan", date: "2026-12-14" }],
  });
  expect(db.db.prepare("SELECT amount, item, occurred_at FROM expenses WHERE profile_id = ?").get(profileId)).toMatchObject({
    amount: 25000,
    item: "Nasi goreng",
    occurred_at: Date.parse("2026-12-14T12:00:00+07:00"),
  });
  expect(db.db.prepare("SELECT source, reporter_name FROM expenses WHERE item = 'Nasi goreng'").get()).toMatchObject({
    source: "mcp",
    reporter_name: "Agen dapur",
  });

  const repeated = resultValue(await client.callTool({ name: "add_expense", arguments: singleArgs }));
  expect(repeated.value).toEqual(single.value);
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM expenses").get()?.count).toBe(1);
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM mcp_requests").get()?.count).toBe(1);

  const bulk = resultValue(await client.callTool({
    name: "add_expenses",
    arguments: {
      expenses: [
        { amount: 12000, item: "Susu", category: "belanja", date: "2026-12-13" },
        { amount: 8000, item: "Roti", category: "makan" },
      ],
    },
  }));
  expect(bulk.isError).toBe(false);
  expect(bulk.value).toMatchObject({ count: 2, total: 20000 });
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  expect(db.db.prepare("SELECT occurred_at FROM expenses WHERE item = 'Roti'").get()).toMatchObject({
    occurred_at: Date.parse(`${today}T12:00:00+07:00`),
  });
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM expenses WHERE profile_id = ?").get(profileId)?.count).toBe(3);

  const found = resultValue(await client.callTool({
    name: "search_expenses",
    arguments: { query: "nasi", period: "all" },
  }));
  expect(found.isError).toBe(false);
  expect(found.value).toMatchObject({
    period: "all",
    count: 1,
    expenses: [{ item: "Nasi goreng", amount: 25000, category: "makan" }],
  });

  const summary = resultValue(await client.callTool({
    name: "spending_summary",
    arguments: { query: "nasi", period: "all" },
  }));
  expect(summary.value).toMatchObject({ total: 25000, count: 1 });

  const grouped = resultValue(await client.callTool({
    name: "spending_summary",
    arguments: { period: "all", group_by: "category" },
  }));
  expect(grouped.value).toMatchObject({ total: 45000, count: 3 });
  expect(grouped.value.groups).toEqual(
    expect.arrayContaining([
      { category: "makan", total: 33000, count: 2 },
      { category: "belanja", total: 12000, count: 1 },
    ]),
  );
  await client.close();
  db.db.close();
});

it("filters reads by Jakarta period", async () => {
  const { db, token } = await setup();
  const client = await connectClient(db, token);
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const add = (amount: number, item: string, date: string) =>
    client.callTool({
      name: "add_expense",
      arguments: { amount, item, category: "makan", date },
    });
  await add(10000, "Kopi", today);
  await add(5000, "Kopi lama", "2020-01-01");
  const month = resultValue(await client.callTool({
    name: "search_expenses",
    arguments: { query: "kopi", period: "this_month" },
  }));
  expect(month.value).toMatchObject({ count: 1 });
  const all = resultValue(await client.callTool({
    name: "search_expenses",
    arguments: { query: "kopi", period: "all" },
  }));
  expect(all.value).toMatchObject({ count: 2 });
  const last = resultValue(await client.callTool({
    name: "search_expenses",
    arguments: { period: "last_month" },
  }));
  expect(last.value).toMatchObject({ count: 0 });
  const summary = resultValue(await client.callTool({
    name: "spending_summary",
    arguments: { query: "kopi", period: "this_month" },
  }));
  expect(summary.value).toMatchObject({ count: 1, total: 10000 });
  await client.close();
  db.db.close();
});

it("rejects invalid rows and unknown categories without saving anything", async () => {
  const { db, profileId, token } = await setup();
  const client = await connectClient(db, token);
  const missing = resultValue(await client.callTool({
    name: "add_expenses",
    arguments: {
      expenses: [
        { amount: 10000, item: "Kopi", category: "makan" },
        { amount: 5000, item: "Permen", category: "jajan" },
      ],
    },
  }));
  expect(missing.isError).toBe(true);
  expect(missing.value.error).toContain("Unknown category: jajan");
  expect(missing.value.categories).toContain("makan");
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM expenses").get()?.count).toBe(0);

  const zero = resultValue(await client.callTool({
    name: "add_expense",
    arguments: { amount: 0, item: "Kopi", category: "makan" },
  }));
  expect(zero.isError).toBe(true);
  expect(zero.value.error).toContain("Too small");

  const badDate = resultValue(await client.callTool({
    name: "add_expense",
    arguments: { amount: 1000, item: "Kopi", category: "makan", date: "2026-02-30" },
  }));
  expect(badDate.isError).toBe(true);
  expect(badDate.value.error).toContain("YYYY-MM-DD");

  await client.close();
  db.db.prepare("UPDATE profiles SET archived = 1 WHERE id = ?").run(profileId);
  expect((await callMcp(db, token, {
    jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_categories", arguments: {} },
  })).status).toBe(403);
  db.db.close();
});

it("creates, lists, and revokes profile tokens", async () => {
  const { db, profileId, token } = await setup();
  const listed = await (await agent(new Request(`https://rekap.example/api/agent?profile=${profileId}`), db as unknown as D1Database, "https://rekap.example")).json() as {
    endpoint: string;
    tokens: Array<{ id: string; name: string; last_used_at: number | null }>;
  };
  expect(listed.endpoint).toBe("https://rekap.example/api/mcp");
  expect(listed.tokens).toHaveLength(1);
  expect(listed.tokens[0]).toMatchObject({ name: "Agen dapur", last_used_at: null });
  const stored = db.db.prepare("SELECT token_hash FROM mcp_tokens").get() as { token_hash: string };
  expect(stored.token_hash).not.toBe(token);
  expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);

  const client = await connectClient(db, token);
  await client.listTools();
  await client.close();
  expect(db.db.prepare("SELECT last_used_at FROM mcp_tokens").get()?.last_used_at).toEqual(expect.any(Number));

  await agent(new Request("https://rekap.example/api/agent", {
    method: "POST",
    body: JSON.stringify({ action: "revokeToken", profileId, tokenId: listed.tokens[0].id }),
  }), db as unknown as D1Database, "https://rekap.example");
  expect((await callMcp(db, token, { jsonrpc: "2.0", id: 2, method: "ping" })).status).toBe(401);

  db.db.prepare("UPDATE profiles SET archived = 1 WHERE id = ?").run(profileId);
  const archived = await agent(new Request("https://rekap.example/api/agent", {
    method: "POST",
    body: JSON.stringify({ action: "createToken", profileId, name: "Baru" }),
  }), db as unknown as D1Database, "https://rekap.example");
  expect(archived.status).toBe(400);
  db.db.close();
});

it("serves the 2025-era handshake with instructions", async () => {
  const { db, token } = await setup();
  const client = await connectClient(db, token, "legacy");
  expect(client.getNegotiatedProtocolVersion()).toMatch(/^2025-/);
  expect(client.getProtocolEra()).toBe("legacy");
  expect(client.getInstructions()).toContain("list_categories");
  const tools = await client.listTools();
  expect(tools.tools).toHaveLength(5);
  await client.close();
  db.db.close();
});
