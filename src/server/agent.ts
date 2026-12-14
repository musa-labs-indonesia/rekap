import type { D1Database } from "@cloudflare/workers-types/index";

type Payload = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const bad = (message: string, status = 400) => Response.json({ error: message }, { status });

async function tokenHash(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `rekap_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export type McpProfile = { id: string; name: string; archived: number; tokenName: string };

export async function authenticateToken(
  db: D1Database,
  authorization: string | null,
): Promise<McpProfile | null> {
  const match = authorization?.match(/^Bearer\s+(rekap_[0-9a-f]{64})$/i);
  if (!match) return null;
  const row = await db
    .prepare(
      "SELECT p.id, p.name, p.archived, t.id AS token_id, t.name AS token_name FROM mcp_tokens t JOIN profiles p ON p.id = t.profile_id WHERE t.token_hash = ?",
    )
    .bind(await tokenHash(match[1].toLowerCase()))
    .first<McpProfile & { token_id: string; token_name: string }>();
  if (!row) return null;
  await db
    .prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?")
    .bind(Date.now(), row.token_id)
    .run();
  return { id: row.id, name: row.name, archived: row.archived, tokenName: row.token_name };
}

export async function agent(request: Request, db: D1Database, appUrl: string): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const profileId = url.searchParams.get("profile") || "";
    const profile = await db
      .prepare("SELECT id, archived FROM profiles WHERE id = ?")
      .bind(profileId)
      .first<{ id: string; archived: number }>();
    if (!profile) return bad("Profil tidak ditemukan.", 404);
    const tokens = (
      await db
        .prepare(
          "SELECT id, name, created_at, last_used_at FROM mcp_tokens WHERE profile_id = ? ORDER BY created_at DESC",
        )
        .bind(profileId)
        .all()
    ).results;
    return Response.json({ endpoint: `${new URL(appUrl).origin}/api/mcp`, tokens });
  }
  let body: Payload;
  try {
    body = (await request.json()) as Payload;
  } catch {
    return bad("Permintaan tidak valid.");
  }
  const action = text(body.action);
  const profileId = text(body.profileId);
  const profile = await db
    .prepare("SELECT id, archived FROM profiles WHERE id = ?")
    .bind(profileId)
    .first<{ id: string; archived: number }>();
  if (!profile) return bad("Profil tidak ditemukan.", 404);
  if (action === "createToken") {
    if (profile.archived) return bad("Profil ini sudah diarsipkan.");
    const name = text(body.name) || "Agen";
    if (name.length > 60) return bad("Nama token tidak valid.");
    const count = await db
      .prepare("SELECT COUNT(*) AS count FROM mcp_tokens WHERE profile_id = ?")
      .bind(profileId)
      .first<{ count: number }>();
    if ((count?.count ?? 0) >= 10)
      return bad("Cabut token lama sebelum membuat token baru. Batas 10 token per profil.");
    const token = newToken();
    await db
      .prepare(
        "INSERT INTO mcp_tokens (id, profile_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(crypto.randomUUID(), profileId, name, await tokenHash(token), Date.now())
      .run();
    return Response.json({ token });
  }
  if (action === "revokeToken") {
    await db
      .prepare("DELETE FROM mcp_tokens WHERE id = ? AND profile_id = ?")
      .bind(text(body.tokenId), profileId)
      .run();
    return Response.json({ ok: true });
  }
  return bad("Tindakan tidak dikenal.");
}
