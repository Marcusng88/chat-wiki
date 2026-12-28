import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chunk,
  conflicts,
  preferred,
  refKey,
  reviewFor,
  search,
  seeds,
  verify,
} from "./engine.mjs";
const pair = (name, one, two) =>
  [one, two].map((raw, i) => ({ id: name + i, raw })).flatMap(chunk);
test("citation ranges refer to original text, including whitespace, repeated sentences and Unicode", () => {
  const doc = {
    id: "source",
    raw: "  ☀ Hello!\n\nTwo. Two.\n" + "word ".repeat(190),
  };
  const refs = chunk(doc);
  assert.ok(refs.length >= 5);
  for (const r of refs) {
    assert.ok(verify(doc, r));
    assert.ok(!verify(doc, { ...r, text: r.text + "!" }));
    assert.ok(!verify({ ...doc, id: "other" }, r));
  }
});
test("a decision survives reload but cannot silence another set or a third revision", () => {
  const docs = pair("a", ...seeds.map((x) => x[1]));
  const [g] = conflicts(docs);
  const hits = search(docs, "When is the Aurora launch?");
  assert.equal(reviewFor([g], hits, {}), g);
  const decisions = JSON.parse(
    JSON.stringify({ [g.key]: { winner: refKey(g.items[1]) } }),
  );
  assert.equal(reviewFor([g], hits, decisions), undefined);
  assert.match(preferred(hits, [g], decisions)[0].text, /21/);
  const more = docs.concat(
    pair("b", "The ferry fare is $12.", "The ferry fare is $16."),
  );
  assert.equal(
    reviewFor(
      conflicts(more),
      search(more, "What is the ferry fare?"),
      decisions,
    ).claim,
    "ferry fare",
  );
  const updated = docs.concat(
    chunk({ id: "new", raw: "The Aurora launch date is June 8." }),
  );
  assert.equal(
    reviewFor(conflicts(updated), search(updated, "Aurora launch"), decisions)
      .items.length,
    3,
  );
  assert.ok(
    reviewFor(
      conflicts(pair("replacement", ...seeds.map((x) => x[1]))),
      search(pair("replacement", ...seeds.map((x) => x[1])), "Aurora launch"),
      decisions,
    ),
  );
});
test("matches agree, unrelated queries stay empty, and semantic ranking takes real scores separately", () => {
  const same = pair("a", "Seats: 20", "Seats: 20");
  assert.equal(conflicts(same).length, 0);
  assert.equal(search(same, "forest").length, 0);
  assert.equal(search(same, "capacity", [0.1, 0.7])[0].id, "a1");
});
import { inSource } from "./engine.mjs";
test("reject invented wiki or answer content", () => {
  const text = "The telescope is stored in Juniper Hall.";
  assert.equal(inSource("Juniper Hall", text), true);
  assert.equal(inSource("The telescope is stored in the city.", text), false);
  assert.equal(inSource("", text), false);
});
