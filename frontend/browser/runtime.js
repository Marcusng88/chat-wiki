"use client";
import { useChatStore } from "@/store/useChatStore";
import { useDocumentStore } from "@/store/useDocumentStore";
import { useUIStore } from "@/store/useUIStore";
import { HITLPayloadSchema } from "@/lib/contract/hitl";
import { fileTypeFromExtension } from "@/lib/types";
import { open, initial, save, source } from "./storage";
import {
  seeds,
  chunk,
  conflicts,
  refKey,
  reviewFor,
  preferred,
  search,
  verify,
  inSource,
} from "./engine.mjs";
import { extract } from "./extract";

let state, opening, worker, pending;
let queue = Promise.resolve();
const chat = () => useChatStore.getState();
const emit = (action) => chat().dispatch(action);
const status = (localStatus) => useUIStore.setState({ localStatus });
const doc = (id) => state.docs.find((d) => d.id === id);
const passages = () => state.docs.flatMap(chunk);
function render() {
  const unresolved = conflicts(passages()).filter(
    (g) => !state.decisions[g.key],
  );
  useDocumentStore
    .getState()
    .setDocuments(
      state.docs.map((d) => ({
        ...d,
        hasConflict: unresolved.some((g) => g.items.some((p) => p.id === d.id)),
        addedAt: new Date(d.addedAt).toLocaleDateString(),
      })),
    );
}
export function start() {
  return (opening ??= open()
    .then((value) => {
      state = value;
      render();
      useChatStore.setState({ messages: state.history });
    })
    .catch((e) => {
      status("Cannot open SQLite. Enable IndexedDB and reload. " + e.message);
    }));
}
// Serialize inference, source mutations and history writes for a single tab.
// Cross-tab updates are also checked against the snapshot revision on save.
function enqueue(fn) {
  const task = queue.then(async () => {
    await start();
    if (!state) throw Error("Library unavailable");
    status("");
    await fn();
    status("");
  });
  queue = task.catch((e) => {
    status(e.message);
    if (chat().isStreaming) emit({ type: "RUN_ERROR", message: e.message });
  });
  return queue;
}
async function commit(patch) {
  state = await save({ ...state, ...patch });
  render();
}
function release() {
  worker?.terminate();
  worker = null;
}
function infer(data) {
  return new Promise((resolve, reject) => {
    worker ??= new Worker("/inference.js", { type: "module" });
    const timer = setTimeout(
      () => fail("Model timed out. Try keyword search."),
      180000,
    );
    function fail(message) {
      clearTimeout(timer);
      release();
      reject(Error(message || "Cannot load model"));
    }
    worker.onerror = (e) => fail(e.message);
    let partial = "";
    worker.onmessage = ({ data }) => {
      if (data.label) {
        status(data.label);
        return;
      }
      if ("delta" in data) {
        partial += data.delta;
        status("FLAN-T5 · " + partial);
        return;
      }
      clearTimeout(timer);
      if (data.error) fail(data.error);
      else resolve(data.result);
    };
    worker.postMessage(data);
  });
}
const markdown = (s) => s.replace(/([\\\[\]()*_!`<>])/g, "\\$1");
async function rankPassages(q,parts) {
  if (localStorage.getItem("demo.cloud.v1") && state.docs.every(doc=>seeds.some(([title,raw])=>doc.title===title && doc.raw===raw))) {
    try {
      const vector=await infer({task:"queryVector",q});
      const response=await fetch("/api/workspace",{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json","X-Workspace":"1"},body:JSON.stringify({op:"rank",vector}),signal:AbortSignal.timeout(4500)});
      if(response.ok){
        const {rows}=await response.json();
        const scores=parts.map(p=>rows.find(row=>row.passage===p.text)?.score);
        if(scores.every(Number.isFinite))return scores;
      }
    } catch { /* If the network fails, run the same comparison on device. */ }
  }
  return infer({task:"rank",q,passages:parts});
}
async function wiki(d) {
  const context = d.raw.slice(0, 1200);
  let summary = await infer({ task: "summary", context });
  let method = "FLAN-T5 summary of the opening passage";
  if (!inSource(summary, context)) {
    const parts = chunk(d);
    const scores = await infer({
      task: "rank",
      q: d.topics.join(" ") || d.title,
      passages: parts,
    });
    summary = parts
      .map((p, i) => ({ ...p, score: scores[i] }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .sort((a, b) => a.start - b.start)
      .map((p) => p.text)
      .join(" ");
    method = "MiniLM selected these source passages";
  }
  return {
    ...d,
    summary,
    method,
    wikiPage:
      "### " +
      markdown(d.title) +
      "\n\n" +
      markdown(summary) +
      "\n\n**Topics** · " +
      d.topics.join(" · ") +
      "\n\n*" +
      method +
      ". Verify in Raw.*",
  };
}
async function ensureWiki(id) {
  const d = doc(id);
  if (!d || d.summary) return;
  const next = await wiki(d);
  await commit({ docs: state.docs.map((item) => (item === d ? next : item)) });
}
export const generateWiki = (id) => enqueue(() => ensureWiki(id));
export const listDocuments = async () => useDocumentStore.getState().documents;
export const getDocumentRaw = async (id) => doc(id)?.raw || "";
export const resolveConflicts = () =>
  enqueue(async () => {
    await commit({ docs: state.docs.map((d) => ({ ...d, scanned: true })) });
  });
export const upload = (files) =>
  enqueue(async () => {
    if (pending)
      throw Error("Finish or skip the pending review before uploading.");
    for (const file of files) {
      const temp = {
        id: crypto.randomUUID(),
        title: file.name,
        fileType: fileTypeFromExtension(file.name),
        pages: 1,
        size: file.size + " bytes",
        addedAt: "just now",
      };
      function stage(step, reason) {
        useDocumentStore
          .getState()
          .setDocuments((rows) => [
            { ...temp, status: step, failReason: reason },
            ...rows.filter((r) => r.id !== temp.id),
          ]);
      }
      try {
        if (state.docs.length >= 16)
          throw Error("Library limit is 16 documents.");
        stage("extracting");
        const raw = await extract(file, status);
        stage("chunking");
        const d = source(file.name, raw);
        const parts = chunk(d);
        if (passages().length + parts.length > 400)
          throw Error("Library limit is 400 passages.");
        stage("embedding");
        await infer({ task: "embed", passages: parts });
        stage("generating_wiki");
        const ready = await wiki(d);
        stage("indexing");
        await commit({
          docs: [ready, ...state.docs],
          originals: { ...state.originals, [ready.id]: file },
        });
      } catch (e) {
        stage("failed", e.message);
        throw e;
      }
    }
  });
export const deleteDocument = (id) =>
  enqueue(async () => {
    if (pending) {
      render();
      throw Error("Resolve or skip the pending review first.");
    }
    const originals = { ...state.originals };
    delete originals[id];
    await commit({
      docs: state.docs.filter((d) => d.id !== id),
      decisions: Object.fromEntries(
        Object.entries(state.decisions).filter(([k]) => !k.includes(id)),
      ),
      history: [],
      originals,
    });
    useChatStore.setState({ messages: [] });
    release();
  });
export const reset = () =>
  enqueue(async () => {
    await commit(initial());
    release();
    location.reload();
  });
export const clearHistory = () =>
  enqueue(async () => {
    pending = null;
    await commit({ history: [] });
  });

// Only application-selected OpenUI components run. Document text and model
// tokens are positional string arguments, never executable component programs.
const card = (name, ...args) =>
  name + "(" + args.map((x) => JSON.stringify(x)).join(", ") + ")";
async function respond(cards) {
  const blockId = crypto.randomUUID();
  emit({ type: "BLOCK_STARTED", blockId });
  const names = cards.map((_, i) => "item" + i);
  const program = [
    "root = Card([" + names.join(", ") + "])",
    ...cards.map((c, i) => names[i] + " = " + c),
  ].join("\n");
  emit({ type: "BLOCK_DELTA", blockId, delta: program });
  emit({ type: "BLOCK_CLOSED", blockId });
  emit({ type: "RUN_FINISHED" });
  await commit({
    history: chat()
      .messages.filter((m) => ["user", "agent"].includes(m.role))
      .slice(-30),
  });
}
function review(group, turn) {
  const hitl = HITLPayloadSchema.parse({
    conflict_id: group.key,
    conflict_type: "contradictory",
    detail:
      "The sources give different values for **" +
      markdown(group.claim) +
      "**. Compare the original passages below.",
    recommendation:
      "Check the dates and authority of the documents. This rule-based check cannot establish which one is correct.",
    documents: group.items.map((p) => ({
      id: refKey(p),
      title: doc(p.id).title,
      stance: p.text,
      created_at: new Date(doc(p.id).addedAt).toLocaleDateString(),
    })),
  });
  pending = { group, turn };
  emit({ type: "INTERRUPTED", hitl });
  emit({ type: "RUN_FINISHED" });
}
export function resolveHITL(action, choice, notes) {
  if (!pending) return;
  const { group, turn } = pending;
  pending = null;
  emit({ type: "RESUMING" });
  return enqueue(async () => {
    if (action === "approve") {
      if (
        !group.items.some((p) => refKey(p) === choice && verify(doc(p.id), p))
      )
        throw Error("Source changed. Ask again.");
      await commit({
        decisions: { ...state.decisions, [group.key]: { winner: choice } },
      });
    } else {
      turn.skip.push(group.key);
      if (action === "modify") turn.note = notes?.slice(0, 300);
    }
    await answer(turn);
  });
}
export function send(text) {
  if (chat().isStreaming || pending) return;
  emit({ type: "USER_SENT", text, msgId: crypto.randomUUID() });
  return enqueue(() => answer({ q: text.slice(0, 600), skip: [] }));
}
async function answer(turn) {
  const q = turn.q.replace(/^\/search\s+/i, "").trim();
  const lexical = /^\/search\s+/i.test(turn.q);
  const docs = useDocumentStore.getState().documents.filter((d) => doc(d.id));
  if (!lexical && docs.length) {
    if (/^list my sources$/i.test(q))
      return respond(
        docs.map((d) =>
          card(
            "DocumentCard",
            d.title,
            d.hasConflict ? "conflict" : "ready",
            d.summary || d.raw.slice(0, 140),
            d.topics,
            d.id,
          ),
        ),
      );
    if (
      /^summarize my sources$|^give me the key takeaways for a random source$/i.test(
        q,
      )
    ) {
      const picked = /random/i.test(q)
        ? [docs[Math.floor(Math.random() * docs.length)]]
        : docs;
      const cards = [];
      for (const d of picked) {
        await ensureWiki(d.id);
        cards.push(
          card(
            "WikiSummaryCard",
            d.title,
            markdown(doc(d.id).summary) + "\n\n*" + doc(d.id).method + "*",
            d.topics,
            d.id,
            d.hasConflict,
          ),
        );
      }
      return respond(cards);
    }
  }
  const parts = passages(),
    groups = conflicts(parts);
  const unresolved = groups.filter((g) => !turn.skip.includes(g.key));
  let hits = search(parts, q);
  let failure = "";
  if (!lexical && parts.length) {
    const direct = reviewFor(unresolved, hits, state.decisions);
    if (direct) return review(direct, turn);
    try {
      turn.scores ??= await rankPassages(q,parts);
      hits = search(parts, q, turn.scores);
      const semantic = reviewFor(unresolved, hits, state.decisions);
      if (semantic) return review(semantic, turn);
      hits = preferred(hits, groups, state.decisions);
    } catch (e) {
      failure = "AI unavailable. Keyword matches only. " + e.message;
    }
  }
  const refs = hits.slice(0, lexical ? 6 : 3);
  if (!refs.every((p) => verify(doc(p.id), p)))
    throw Error("Invalid citation. Ask again.");
  const cards = [];
  if (!refs.length)
    cards.push(
      card(
        "KnowledgeGapCard",
        q,
        "Try another source term or add a file.",
        [...new Set(docs.flatMap((d) => d.topics))].slice(0, 6),
      ),
    );
  else if (!lexical && !failure) {
    try {
      const context = refs
        .map((r) => r.text)
        .join("\n")
        .slice(0, 1200);
      const output = await infer({
        task: "answer",
        q: turn.note ? q + " " + turn.note : q,
        context,
      });
      if (inSource(output, context))
        cards.push(
          card(
            "TextContent",
            "**FLAN-T5 · Generated answer**\n\n" +
              markdown(output) +
              "\n\n*Check against the retrieved passages below.*",
          ),
        );
      else
        cards.push(
          card(
            "TextContent",
            "FLAN-T5 returned wording that could not be verified. Inspect the retrieved passages below.",
          ),
        );
    } catch (e) {
      failure = "Generation unavailable. Retrieved passages only. " + e.message;
    }
  }
  if (failure) cards.push(card("TextContent", markdown(failure)));
  if (refs.length) {
    cards.push(
      card(
        "TextContent",
        turn.scores
          ? "**Evidence · MiniLM + keywords**"
          : "**Keyword search · exact passages**",
      ),
    );
    refs.forEach((p, i) =>
      cards.push(
        card(
          "CitationCard",
          i + 1,
          doc(p.id).title,
          p.text,
          p.id + "|" + p.start + "|" + p.text.length,
        ),
      ),
    );
  }
  return respond(cards);
}
