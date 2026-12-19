import { neon } from "@neondatabase/serverless";

export const dynamic = "force-dynamic";

let ready = false;
async function db() {
  const sql = neon(process.env.DATABASE_URL);
  if (!ready) {
    await sql`CREATE TABLE IF NOT EXISTS logs (
      id BIGSERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ DEFAULT now(),
      session_id TEXT, question TEXT, answer TEXT, provider TEXT,
      ok BOOLEAN, latency_ms INT, sources JSONB, errors JSONB
    )`;
    ready = true;
  }
  return sql;
}
const cut = (s, n) => String(s ?? "").slice(0, n);

export async function POST(req) {
  // 只接受從本站頁面送來的紀錄
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host"))
    return Response.json({ error: "forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    console.log(JSON.stringify({ type: "rag_query", q: cut(b.question, 200), provider: b.provider, ok: !!b.ok }));
    const sql = await db();
    await sql`INSERT INTO logs (session_id, question, answer, provider, ok, latency_ms, sources, errors)
      VALUES (${cut(b.sessionId, 64)}, ${cut(b.question, 2000)}, ${cut(b.answer, 8000)}, ${cut(b.provider, 20)},
        ${!!b.ok}, ${Number(b.latencyMs) || 0},
        ${JSON.stringify((b.sources ?? []).slice(0, 20))}::jsonb, ${JSON.stringify((b.errors ?? []).slice(0, 5))}::jsonb)`;
    return Response.json({ ok: true });
  } catch (e) {
    console.error("log failed", e);
    return Response.json({ error: "log failed" }, { status: 500 });
  }
}

export async function GET(req) {
  const token = process.env.ADMIN_TOKEN;
  if (!token || req.headers.get("authorization") !== `Bearer ${token}`)
    return Response.json({ error: "unauthorized" }, { status: 401 });
  const sql = await db();
  return Response.json(await sql`SELECT * FROM logs ORDER BY id DESC LIMIT 200`);
}
