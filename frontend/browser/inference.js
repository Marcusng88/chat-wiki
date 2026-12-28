import { pipeline, env, TextStreamer } from "./transformers.min.js";
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = "/models/";
env.backends.onnx.wasm.wasmPaths = self.location.origin + "/";
env.backends.onnx.wasm.numThreads = 1;
env.useBrowserCache = !!self.caches;
let encoder, writer;
const cache = new Map();
function status(label) {
  self.postMessage({ label });
}
function options(name) {
  return {
    device: "wasm",
    dtype: "q8",
    progress_callback: (e) => {
      if (e.status === "progress" && e.file.endsWith(".onnx"))
        status(
          name +
            " · " +
            e.file.split("/").pop().split("_")[0] +
            " " +
            Math.round(e.progress) +
            "%",
        );
    },
  };
}
async function embed(text) {
  const result = await encoder(text, { pooling: "mean", normalize: true });
  return result.data;
}
self.onmessage = async ({ data }) => {
  try {
    if (["rank","embed","queryVector"].includes(data.task)) {
      status("Loading MiniLM");
      encoder ??= await pipeline(
        "feature-extraction",
        "mini",
        options("MiniLM"),
      );
      if (data.task === "queryVector") {
        self.postMessage({result:Array.from(await embed(data.q))});
        return;
      }
      const query = data.task === "rank" ? await embed(data.q) : null;
      const scores = [];
      for (const p of data.passages) {
        status(
          "Comparing passages · " +
            (scores.length + 1) +
            " / " +
            data.passages.length,
        );
        if (!cache.has(p.text)) cache.set(p.text, await embed(p.text));
        if (query)
          scores.push(
            query.reduce((sum, x, i) => sum + x * cache.get(p.text)[i], 0),
          );
      }
      self.postMessage({ result: scores });
    } else {
      status("Loading FLAN-T5");
      writer ??= await pipeline(
        "text2text-generation",
        "flan",
        options("FLAN-T5"),
      );
      status("Generating on this device");
      const prompt =
        data.task === "summary"
          ? "Summarize the following text: " + data.context
          : "Answer the question using the context.\nContext: " +
            data.context +
            "\nQuestion: " +
            data.q +
            "\nAnswer:";
      const [out] = await writer(prompt, {
        ...(data.task === "answer"
          ? {
              streamer: new TextStreamer(writer.tokenizer, {
                skip_special_tokens: true,
                callback_function: (delta) => self.postMessage({ delta }),
              }),
            }
          : {}),
        max_new_tokens: 48,
        do_sample: false,
        no_repeat_ngram_size: 4,
      });
      const result = out.generated_text.trim();
      if (!result) throw Error("Empty generation");
      self.postMessage({ result });
    }
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
