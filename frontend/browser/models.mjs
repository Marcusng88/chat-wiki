import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

// Apache-2.0 conversions. Pin revisions and check the LFS object digests before publication.
const models = [
  [
    "mini",
    "Xenova/all-MiniLM-L6-v2",
    "751bff37182d3f1213fa05d7196b954e230abad9",
    {
      "onnx/model_quantized.onnx":
        "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
    },
  ],
  [
    "flan",
    "Xenova/flan-t5-small",
    "311454e83bc784267fd7eef5940ee854144abbec",
    {
      "generation_config.json": null,
      "onnx/encoder_model_quantized.onnx":
        "968ce399b8dcdfd4c36833db51e9f78f327f7272ee9e2777fc2b3c8693208e90",
      "onnx/decoder_model_merged_quantized.onnx":
        "73e2e942503221d7844715a8d824f68d8a2e878483f1c923849c177f0c441df1",
    },
  ],
];
for (const [name, id, revision, weights] of models) {
  for (const [file, hash] of Object.entries({
    "config.json": null,
    "tokenizer_config.json": null,
    "tokenizer.json": null,
    ...weights,
  })) {
    const path = "models/" + name + "/" + file;
    await mkdir(dirname(path), { recursive: true });
    const valid = (data) =>
      hash
        ? createHash("sha256").update(data).digest("hex") === hash
        : !!JSON.parse(data);
    const cached = await readFile(path).catch(() => null);
    if (cached && valid(cached)) continue;
    console.log("Fetching", path);
    for (let i = 0; i < 4; i++) {
      try {
        const r = await fetch(
          "https://huggingface.co/" + id + "/resolve/" + revision + "/" + file,
          { signal: AbortSignal.timeout(120000) },
        );
        if (!r.ok) throw Error("HTTP " + r.status);
        const data = Buffer.from(await r.arrayBuffer());
        if (!valid(data)) throw Error("Invalid model asset");
        await writeFile(path, data);
        break;
      } catch (e) {
        console.warn(path, e.message);
        if (i === 3) throw Error("Cannot prepare " + path);
        await pause(1500 * (i + 1));
      }
    }
  }
}
