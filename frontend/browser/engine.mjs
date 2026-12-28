export const seeds = [
  [
    "Field guide.md",
    "The Aurora launch date is May 14, 2027.\nThe flight team will test the camera at North Pier.\nThe Aurora balloon carries a thermal camera and a radio beacon.",
  ],
  [
    "Flight bulletin.txt",
    "The Aurora launch date is May 21, 2027.\nHigh winds delayed the original departure.\nThe recovery team will meet at Cedar Lake.",
  ],
];
const stop = new Set(
  "what why where which when who how much many are were do does did will would should can is has have had with and from for into its that this their there the was our about tell give please me".split(
    " ",
  ),
);
export const words = (s) => [
  ...new Set(
    (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(
      (w) => w.length > 1 && !stop.has(w),
    ),
  ),
];
export function chunk(doc) {
  const result = [];
  for (const match of doc.raw.matchAll(/[^\n]+/gu)) {
    for (const { segment, index } of new Intl.Segmenter("en", {
      granularity: "sentence",
    }).segment(match[0])) {
      let start = match.index + index;
      let rest = segment;
      while (rest) {
        const end =
          rest.length <= 500
            ? rest.length
            : Math.max(300, rest.lastIndexOf(" ", 500));
        const part = rest.slice(0, end);
        const text = part.trim();
        if (text)
          result.push({ id: doc.id, start: start + part.indexOf(text), text });
        rest = rest.slice(end);
        start += end;
      }
    }
  }
  return result;
}
// Conservative filter for the small generator. A match is still not proof
// that the passage answers the question or is true.
export function inSource(candidate, text) {
  const normalize = (s) =>
    s
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ")
      .replace(/[.!?]+$/, "");
  const excerpt = normalize(candidate);
  return excerpt.length > 0 && normalize(text).includes(excerpt);
}
export function verify(doc, ref) {
  return (
    doc?.id === ref.id &&
    Number.isInteger(ref.start) &&
    ref.start >= 0 &&
    !!ref.text &&
    doc.raw.slice(ref.start, ref.start + ref.text.length) === ref.text
  );
}
function claim(text) {
  const s = text
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
  const field = s.match(
    /^(.{2,100}?)(?:\s*(?::|=)\s*|\s+(?:is|are|was|will be|costs?|starts?|opens?|launches?|requires?|has|lasts?|takes?|allows?)\s+)(.+)$/,
  );
  const normalize = (x) =>
    x
      .replace(/\b(the|a|an|our|current|new|updated|now)\b/g, "")
      .trim()
      .replace(/\s+/g, " ");
  if (field) {
    const key = normalize(field[1]);
    if (key) return [key, normalize(field[2])];
  }
  if (/\d/.test(s)) return [normalize(s.replace(/\d+(?:[.,]\d+)*/g, "#")), s];
}
export function conflicts(passages) {
  const groups = new Map();
  for (const p of passages) {
    const parts = claim(p.text);
    if (!parts) continue;
    const [key, value] = parts;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...p, value });
  }
  return [...groups]
    .filter(
      ([, items]) =>
        new Set(items.map((p) => p.id)).size > 1 &&
        new Set(items.map((p) => p.value)).size > 1,
    )
    .map(([claim, items]) => ({
      claim,
      items,
      key: JSON.stringify(items.map((p) => [p.id, p.start, p.text]).sort()),
    }));
}
export const refKey = (p) => p.id + ":" + p.start;
export function search(passages, q, vectors) {
  const terms = words(q);
  const index = passages.map((p) => new Set(words(p.text)));
  const df = terms.map((t) => index.filter((tokens) => tokens.has(t)).length);
  const weights = df.map((n) => 1 + Math.log((1 + passages.length) / (1 + n)));
  return passages
    .map((p, i) => {
      const score = terms.reduce(
        (a, t, j) => a + (index[i].has(t) ? weights[j] : 0),
        0,
      );
      const lexical = score / (weights.reduce((a, b) => a + b, 0) || 1);
      const similarity = vectors?.[i];
      return {
        ...p,
        lexical,
        similarity,
        rank: lexical * 0.55 + (similarity ?? 0) * 0.45,
      };
    })
    .filter((p) => p.lexical > 0 || p.similarity >= 0.4)
    .sort((a, b) => b.rank - a.rank);
}
export function reviewFor(groups, ranked, decisions) {
  const top = ranked[0]?.rank;
  return groups.find(
    (g) =>
      !decisions[g.key] &&
      g.items.some((p) =>
        ranked.some((r) => refKey(r) === refKey(p) && r.rank >= top * 0.65),
      ),
  );
}
export function preferred(ranked, groups, decisions) {
  const excluded = new Set();
  for (const g of groups) {
    const winner = decisions[g.key]?.winner;
    if (winner)
      for (const p of g.items)
        if (refKey(p) !== winner) excluded.add(refKey(p));
  }
  return ranked.filter((p) => !excluded.has(refKey(p)));
}
