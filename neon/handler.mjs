import { createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
const hash = (input) => createHash("sha256").update(input).digest("hex");
const validToken = (x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const validData = (x) =>
  typeof x === "string" &&
  x.length >= 40 &&
  x.length <= 350000 &&
  /^[a-zA-Z0-9+/]+=*$/.test(x);
const failure = (status) => [status, { error: status }];

// Only named operations are exposed. Tokens identify a single workspace.
export async function run(query, data, address) {
  const { op, token, payload, revision } = data || {};
  const shared = op === "publish" || op === "openQuiz";
  const write = op === "save" || op === "publish";
  const rank = op === "rank";
  if (
    !["save", "load", "erase", "publish", "openQuiz", "rank"].includes(op) ||
    (shared && !false) ||
    (rank && !true)
  )
    return failure(400);
  if (rank) {
    if (
      !Array.isArray(data.vector) ||
      data.vector.length !== 384 ||
      !data.vector.every((v) => Number.isFinite(v) && Math.abs(v) <= 1) ||
      data.vector.every((v) => v === 0)
    )
      return failure(400);
  } else if (
    !validToken(token) ||
    (write && !validData(payload)) ||
    (op === "save" &&
      (!Number.isSafeInteger(revision) ||
        revision < 0 ||
        revision > 2147483646))
  )
    return failure(400);

  // Fixed windows. Never retain a visitor IP or the raw access token.
  const minute = Math.floor(Date.now() / 60000);
  const bucket = hash(address + ":" + minute);
  const [limit] = await query(
    `INSERT INTO guest_limits (bucket,hits,reset_at)
    VALUES ($1,1,now()+interval '2 minutes')
    ON CONFLICT (bucket) DO UPDATE SET hits=guest_limits.hits+1 WHERE guest_limits.hits < 40
    RETURNING hits`,
    [bucket],
  );
  if (!limit) return failure(429);
  if (limit.hits === 1) {
    await query(
      `WITH clean AS (DELETE FROM guest_limits WHERE reset_at < now())
      DELETE FROM guest_workspace WHERE expires_at < now()`,
      [],
    );
  }
  if (rank) {
    const rows = await query(
      "SELECT passage,1-(embedding <=> $1::vector) AS score FROM sample_passage ORDER BY embedding <=> $1::vector LIMIT 20",
      [JSON.stringify(data.vector)],
    );
    return [200, { rows }];
  }
  const key = hash((shared ? "quiz:" : "private:") + token);
  if (op === "erase") {
    await query("DELETE FROM guest_workspace WHERE token_hash=$1", [key]);
    return [200, { deleted: true }];
  }
  if (!write) {
    const [item] = await query(
      `SELECT payload,revision,expires_at FROM guest_workspace
      WHERE token_hash=$1 AND expires_at > now()`,
      [key],
    );
    return item ? [200, item] : failure(404);
  }
  if (shared || revision === 0) {
    // Bound the number of live objects even if a visitor rotates their tokens.
    const [created] = await query(
      `INSERT INTO guest_workspace(token_hash,kind,payload,expires_at)
      SELECT $1,$2,$3, now()+CASE WHEN $2='quiz' THEN interval '24 hours' ELSE interval '7 days' END
      WHERE (SELECT count(*) FROM guest_workspace) < 750
      ON CONFLICT DO NOTHING RETURNING revision,expires_at`,
      [key, shared ? "quiz" : "private", payload],
    );
    return created ? [201, created] : failure(409);
  }
  const [saved] = await query(
    `UPDATE guest_workspace SET payload=$2, revision=revision+1,
    expires_at=now()+interval '7 days' WHERE token_hash=$1 AND revision=$3 AND expires_at>now()
    RETURNING revision,expires_at`,
    [key, payload, revision],
  );
  return saved ? [200, saved] : failure(409);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") return res.status(405).end();
  if (
    !req.headers.origin ||
    req.headers.origin !== "https://" + req.headers.host ||
    req.headers["x-workspace"] !== "1"
  )
    return res.status(403).end();
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || ""))
    return res.status(415).end();
  if (Number(req.headers["content-length"]) > 360000)
    return res.status(413).end();
  try {
    const sql = neon(process.env.DEMO_DATABASE_URL, {
      fetchOptions: { signal: AbortSignal.timeout(7000) },
    });
    const ip = String(
      req.headers["x-vercel-forwarded-for"] ||
        req.headers["x-real-ip"] ||
        "guest",
    ).split(",")[0];
    const [code, body] = await run((s, p) => sql.query(s, p), req.body, ip);
    return res.status(code).json(body);
  } catch {
    return res.status(503).json({ error: "Workspace unavailable" });
  }
}
