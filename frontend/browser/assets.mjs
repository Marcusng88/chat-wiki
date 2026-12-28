import { mkdir, copyFile, readFile, writeFile, cp } from "node:fs/promises";
import { basename } from "node:path";
await import("./models.mjs");
await mkdir("public", { recursive: true });
await cp("models", "public/models", { recursive: true });
const hf = "node_modules/@huggingface/transformers/dist/";
for (const file of [
  "browser/inference.js",
  "LICENSE",
  "node_modules/sql.js/dist/sql-wasm-browser.wasm",
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "node_modules/tesseract.js/dist/worker.min.js",
  "node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js",
  "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  hf + "transformers.min.js",
  hf + "ort-wasm-simd-threaded.jsep.wasm",
  hf + "ort-wasm-simd-threaded.jsep.mjs",
]) {
  await copyFile(file, "public/" + basename(file));
}
let notices = await readFile("browser/NOTICE.txt", "utf8");
notices +=
  "\n\nONNX Runtime Web\n" +
  (await readFile("LICENSE", "utf8")).replace(
    "2026 Marcusng88",
    "Microsoft Corporation",
  );
for (const pkg of [
  "@huggingface/transformers",
  "sql.js",
  "react",
  "react-dom",
  "lucide-react",
  "tesseract.js",
  "tesseract.js-core",
  "pdfjs-dist",
  "fflate",
  "idb-keyval",
  "@fontsource-variable/inter",
  "@fontsource/dm-mono",
]) {
  const path = "node_modules/" + pkg + "/";
  const license = await readFile(path + "LICENSE", "utf8")
    .catch(() => readFile(path + "LICENSE.md", "utf8"))
    .catch(() => readFile(path + "LICENCE", "utf8"));
  notices += "\n\n" + pkg + "\n" + license;
}
await writeFile("public/NOTICE.txt", notices);
