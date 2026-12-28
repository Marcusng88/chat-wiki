// Attach the server-only endpoint to an already staged browser build.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
if (!process.argv[2])
  throw Error("Pass an isolated build directory with vercel.json");
const root = resolve(process.argv[2]);
const config = JSON.parse(await readFile(root + "/vercel.json", "utf8"));
if (!config.outputDirectory || config.outputDirectory === ".")
  throw Error("Use a dedicated static output directory");
const server = dirname(fileURLToPath(import.meta.url));
await mkdir(root + "/api", { recursive: true });
await build({
  entryPoints: [server + "/handler.mjs"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  banner: {
    js: "import {createRequire as _require} from 'node:module'; const require=_require(import.meta.url);",
  },
  outfile: root + "/api/workspace.mjs",
});
config.regions = ["sin1"];
await writeFile(root + "/vercel.json", JSON.stringify(config, null, 2) + "\n");
