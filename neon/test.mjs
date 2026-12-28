import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
const project = "chat-wiki";
const { run } = await import("./handler.mjs");
const file = (f) => readFile(new URL("./" + f, import.meta.url), "utf8");
const db = new PGlite({ extensions: { vector } });
{
  await db.exec(await file("schema.sql"));
  if (project === "chat-wiki")
    for (const row of JSON.parse(await file("passages.json")))
      await db.query("INSERT INTO sample_passage VALUES($1,$2::vector)", [
        row.text,
        JSON.stringify(row.vector),
      ]);
}

const query = async (s, p) => (await db.query(s, p)).rows;
const token = randomBytes(32).toString("hex"),
  payload = randomBytes(52).toString("base64");
const call = async (op, status, extra = {}) => {
  const [code, data] = await run(
    query,
    { op, token, payload, revision: 0, ...extra },
    token,
  );
  assert.equal(code, status, op);
  return data;
};
try {
  await call("save", 400, { token: "bad" });
  await call("save", 201);
  await call("load", 404, { token: randomBytes(32).toString("hex") });
  assert.equal((await call("load", 200)).payload, payload);
  await call("save", 200, { revision: 1 });
  await call("save", 409, { revision: 1 });
  await call("erase", 200);
  await call("load", 404);
  if (project === "chat-wiki") {
    const sample = JSON.parse(await file("passages.json"))[2];
    const { rows } = await call("rank", 200, { vector: sample.vector });
    assert.equal(rows[0].passage, sample.text);
    assert.ok(rows[0].score > 0.99);
  }
  if (project === "quizbit") {
    await call("publish", 201);
    await call("publish", 409);
    await call("load", 404);
    assert.equal((await call("openQuiz", 200)).payload, payload);
    await query(
      "DELETE FROM guest_workspace WHERE payload=$1 AND kind='quiz'",
      [payload],
    );
  }
  {
    for (let i = 0; i < 40; i++)
      await run(query, { op: "load", token }, "quota");
    assert.equal((await run(query, { op: "load", token }, "quota"))[0], 429);
    await db.close();
  }
  console.log(project, "Postgres local", "verified");
} catch (e) {
  console.error(project, e.code, e.message.slice(0, 140));
  process.exitCode = 1;
}
