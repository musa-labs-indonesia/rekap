const bad = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function budget(request: Request, db: D1Database): Promise<Response> {
  let profile: unknown;
  let month: unknown;
  let amount: unknown;
  if (request.method === "GET") {
    const url = new URL(request.url);
    profile = url.searchParams.get("profile");
    month = url.searchParams.get("month");
  } else if (request.method === "POST") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return bad("Permintaan tidak valid.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      return bad("Permintaan tidak valid.");
    ({ profile, month, amount } = body as Record<string, unknown>);
  } else {
    return bad("Metode tidak didukung.", 405);
  }

  if (typeof profile !== "string" || !profile.trim() ||
      typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      (request.method === "POST" && amount !== null &&
        (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0)))
    return bad("Data anggaran tidak valid.");

  const exists = await db.prepare("SELECT id FROM profiles WHERE id = ?").bind(profile).first();
  if (!exists) return bad("Profil tidak ditemukan.", 404);

  if (request.method === "GET") {
    const row = await db.prepare("SELECT amount FROM monthly_budgets WHERE profile_id = ? AND month = ?")
      .bind(profile, month).first<{ amount: number }>();
    return Response.json({ amount: row?.amount ?? null });
  }
  if (amount === null) {
    await db.prepare("DELETE FROM monthly_budgets WHERE profile_id = ? AND month = ?")
      .bind(profile, month).run();
  } else {
    await db.prepare("INSERT INTO monthly_budgets (profile_id, month, amount) VALUES (?, ?, ?) ON CONFLICT(profile_id, month) DO UPDATE SET amount = excluded.amount")
      .bind(profile, month, amount).run();
  }
  return Response.json({ ok: true });
}
