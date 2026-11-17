import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ signedIn: true, db: null as unknown }));
vi.mock("./env", () => ({ authEnv: {}, bindings: { APP_URL: "https://rekap.test", get DB() { return state.db; } } }));
vi.mock("./auth", () => ({ bootstrapOwner: async () => {}, getSession: async () => state.signedIn ? { user: { id: "owner" } } : null }));

import { Route } from "../routes/api/budget";

class Statement {
  private values: SQLInputValue[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...values: SQLInputValue[]) {
    const statement = new Statement(this.db, this.sql);
    statement.values = values;
    return statement;
  }
  async first() { return this.db.prepare(this.sql).get(...this.values) ?? null; }
  async run() { return this.db.prepare(this.sql).run(...this.values); }
}

class TestD1 {
  db = new DatabaseSync(":memory:");
  constructor() {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(readFileSync(new URL("../../migrations/0001_spending.sql", import.meta.url), "utf8"));
    this.db.exec(readFileSync(new URL("../../migrations/0006_monthly_budgets.sql", import.meta.url), "utf8"));
    this.db.exec("INSERT INTO profiles (id, name, chat_id, created_at) VALUES ('a', 'A', '1', 0), ('b', 'B', '2', 0)");
  }
  prepare(sql: string) { return new Statement(this.db, sql); }
}

const handlers = (Route.options as unknown as { server: { handlers: Record<"GET" | "POST", (context: { request: Request }) => Promise<Response>> } }).server.handlers;
const get = (query: string) => handlers.GET({ request: new Request(`https://rekap.test/api/budget?${query}`) });
const post = (body: unknown, origin = "https://rekap.test") => handlers.POST({ request: new Request("https://rekap.test/api/budget", { method: "POST", headers: { Origin: origin }, body: JSON.stringify(body) }) });

afterEach(() => { state.signedIn = true; });

it("sets, updates and deletes budgets independently for each profile and month", async () => {
  const db = new TestD1();
  state.db = db;
  expect(await (await get("profile=a&month=2024-02")).json()).toEqual({ amount: null });
  expect((await post({ profile: "a", month: "2024-02", amount: 100 })).status).toBe(200);
  expect((await post({ profile: "a", month: "2024-02", amount: 200 })).status).toBe(200);
  await post({ profile: "a", month: "2024-03", amount: 300 });
  await post({ profile: "b", month: "2024-02", amount: Number.MAX_SAFE_INTEGER });
  expect(await (await get("profile=a&month=2024-02")).json()).toEqual({ amount: 200 });
  await post({ profile: "a", month: "2024-02", amount: null });
  expect(await (await get("profile=a&month=2024-02")).json()).toEqual({ amount: null });
  expect(await (await get("profile=a&month=2024-03")).json()).toEqual({ amount: 300 });
  expect(await (await get("profile=b&month=2024-02")).json()).toEqual({ amount: Number.MAX_SAFE_INTEGER });
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM profiles").get()?.count).toBe(2);
  db.db.close();
});

it("validates input and reports missing profiles without changing budgets", async () => {
  const db = new TestD1();
  state.db = db;
  for (const month of ["2024-00", "2024-13", "2024-2", "2024-02-01", "abcd-01"]) {
    expect((await get(`profile=a&month=${month}`)).status).toBe(400);
    expect((await post({ profile: "a", month, amount: 1 })).status).toBe(400);
  }
  for (const amount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "100", true, undefined])
    expect((await post({ profile: "a", month: "2024-02", amount })).status).toBe(400);
  for (const body of [null, [], {}, { profile: "", month: "2024-02", amount: 1 }])
    expect((await post(body)).status).toBe(400);
  expect((await handlers.POST({ request: new Request("https://rekap.test/api/budget", { method: "POST", headers: { Origin: "https://rekap.test" }, body: "{" }) })).status).toBe(400);
  expect((await get("profile=missing&month=2024-02")).status).toBe(404);
  expect((await post({ profile: "missing", month: "2024-02", amount: null })).status).toBe(404);
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM monthly_budgets").get()?.count).toBe(0);
  db.db.close();
});

it("enforces authentication and same-origin writes", async () => {
  const db = new TestD1();
  state.db = db;
  state.signedIn = false;
  expect((await get("profile=a&month=2024-02")).status).toBe(401);
  expect((await post({ profile: "a", month: "2024-02", amount: 1 }, "https://evil.test")).status).toBe(401);
  state.signedIn = true;
  expect((await post({ profile: "a", month: "2024-02", amount: 1 }, "https://evil.test")).status).toBe(403);
  expect((await handlers.POST({ request: new Request("https://rekap.test/api/budget", { method: "POST", body: "{}" }) })).status).toBe(403);
  expect((await get("profile=a&month=2024-02")).headers.get("Cache-Control")).toBe("no-store");
  expect(db.db.prepare("SELECT COUNT(*) AS count FROM monthly_budgets").get()?.count).toBe(0);
  db.db.close();
});

it("enforces migration constraints and registers its hash", () => {
  const db = new TestD1();
  const insert = db.db.prepare("INSERT INTO monthly_budgets (profile_id, month, amount) VALUES (?, ?, ?)");
  for (const [profile, month, amount] of [["missing", "2024-01", 1], ["a", "2024-13", 1], ["a", "2024-01", 0], ["a", "2024-01", 1.5], ["a", "2024-01", 9007199254740992]] as const)
    expect(() => insert.run(profile, month, amount)).toThrow();
  insert.run("a", "2024-01", 1);
  expect(() => insert.run("a", "2024-01", 2)).toThrow();
  const migration = readFileSync(new URL("../../migrations/0006_monthly_budgets.sql", import.meta.url));
  const hashes = JSON.parse(readFileSync(new URL("../../migrations/auto-update.json", import.meta.url), "utf8"));
  expect(hashes["0006_monthly_budgets.sql"]).toBe(createHash("sha256").update(migration).digest("hex"));
  db.db.close();
});
