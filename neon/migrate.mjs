import { readFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";
const url = process.env.DEMO_DATABASE_URL;
if (!url) throw Error("Missing DEMO_DATABASE_URL");
const sql = neon(url);
const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
try {
  const schema = await read("./schema.sql");
  const statements = schema
    .split(";")
    .filter((s) => s.trim())
    .map((s) => sql.query(s, []));
  for (const row of JSON.parse(await read("./passages.json"))) {
    statements.push(
      sql.query(
        "INSERT INTO sample_passage(passage,embedding) VALUES ($1,$2::vector) ON CONFLICT (passage) DO UPDATE SET embedding=EXCLUDED.embedding",
        [row.text, JSON.stringify(row.vector)],
      ),
    );
  }
  await sql.transaction(statements);
  console.log("Schema ready.");
} catch (e) {
  console.error("Migration failed", e.code || "connection error");
  process.exitCode = 1;
}
