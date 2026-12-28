import init from "sql.js/dist/sql-wasm-browser.js";
import { createStore, get, update } from "idb-keyval";
import { seeds, chunk, words } from "./engine.mjs";
import { fileTypeFromExtension, DOCUMENT_STATUS } from "../lib/types";
let store;
const key = "library";
let SQL;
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
// A fast click on Cloud can race initial library creation on a new profile.
// Share only the in-flight read. Later calls always read the latest revision.
let openingLibrary;
export function open() {
  return (openingLibrary ??= readLibrary().finally(() => {
    openingLibrary = undefined;
  }));
}
async function readLibrary() {
  store = createStore("chat-wiki-frontend-v1", "sqlite");
  SQL = await init({ locateFile: (f) => "/" + f });
  const saved = await get(key, store);
  if (!saved) return save(initial());
  const db = new SQL.Database(saved.bytes);
  try {
    const rows = (table) =>
      (
        db.exec("SELECT data FROM " + table + " ORDER BY rowid")[0]?.values ||
        []
      ).map(([v]) => JSON.parse(v));
    return {
      docs: rows("documents"),
      history: rows("history"),
      decisions: Object.fromEntries(rows("decisions")),
      rev: saved.rev,
      originals: saved.originals,
    };
  } finally {
    db.close();
  }
}
// A fresh snapshot also removes deleted text from SQLite free pages.
export async function save(state) {
  const db = new SQL.Database();
  try {
    for (const [table, rows] of Object.entries({
      documents: state.docs,
      history: state.history,
      decisions: Object.entries(state.decisions),
    })) {
      db.run("CREATE TABLE " + table + " (data TEXT NOT NULL)");
      for (const row of rows)
        db.run("INSERT INTO " + table + " VALUES (?)", [JSON.stringify(row)]);
    }
    const rev = crypto.randomUUID(),
      bytes = db.export();
    await update(
      key,
      (prev) => {
        if (prev?.rev !== state.rev)
          throw Error("Library changed in another tab. Reload to continue.");
        return { bytes, rev, originals: state.originals };
      },
      store,
    );
    window.dispatchEvent(new Event("workspace-change"));
    return { ...state, rev };
  } finally {
    db.close();
  }
}
