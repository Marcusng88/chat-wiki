import { get, set, flush } from "./cloudData";
import { seeds, chunk, words } from "./engine.mjs";
import { fileTypeFromExtension, DOCUMENT_STATUS } from "../lib/types";
export function source(title, raw) {
  if (!raw.trim() || raw.length > 30000 || raw.includes("\0"))
    throw Error("Use 1–30,000 characters of plain text per source.");
  const doc = {
    id: crypto.randomUUID(),
    title,
    raw,
    fileType: fileTypeFromExtension(title),
    status: DOCUMENT_STATUS.READY,
    addedAt: new Date().toISOString(),
    scanned: false,
    hasConflict: false,
    pages: 1,
    size: new Blob([raw]).size + " bytes",
  };
  const passages = chunk(doc);
  if (!passages.length || passages.length > 250)
    throw Error("Keep each source between 1 and 250 passages.");
  const counts = new Map();
  for (const p of passages)
    for (const word of words(p.text))
      if (word.length > 3) counts.set(word, (counts.get(word) || 0) + 1);
  doc.topics = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([w]) => w);
  return doc;
}
export const initial = () => ({
  docs: seeds.map((pair) => ({ ...source(...pair), scanned: true })),
  originals: {},
  decisions: {},
  history: [],
});
// Attachments live only in memory. Persist extracted text and review state.
export async function open() {
  const docs = get("docs");
  if (!docs) return save(initial());
  return {
    docs,
    history: get("history") ?? [],
    decisions: get("decisions") ?? {},
    originals: {},
  };
}
export async function save(state) {
  set("docs", state.docs);
  set("history", state.history);
  set("decisions", state.decisions);
  await flush();
  return state;
}
