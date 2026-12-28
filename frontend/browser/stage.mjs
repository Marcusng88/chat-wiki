// Build an isolated static export of the real workspace route. Omit the
// authenticated entry points entirely. Never switch off the host's proxy.
import {
  mkdir,
  copyFile,
  readFile,
  writeFile,
  readdir,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
const target = resolve(process.argv[2] || ".browser-build");
async function copy(name) {
  await mkdir(dirname(target + "/" + name), { recursive: true });
  await copyFile(name, target + "/" + name);
}
for (const file of [
  "app/layout.tsx",
  "app/page.tsx",
  "app/favicon.ico",
  "app/globals.css",
  "lib/openui-library.tsx",
  "lib/hooks/useConfirm.ts",
  "lib/types.ts",
  "lib/contract/document.ts",
  "lib/contract/hitl.ts",
  "lib/contract/events.ts",
  "postcss.config.mjs",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "browser/NOTICE.txt",
  "browser/models.mjs",
  "browser/inference.js",
  "browser/runtime.js",
  "browser/storage.js",
  "browser/engine.mjs",
  "browser/extract.js",
  "browser/assets.mjs",
  "browser/Cloud.tsx",
  "browser/cloudData.ts",
  "browser/session.ts",
  "browser/hooks.ts",
  "browser/serve.mjs",
])
  await copy(file);
for (const dir of ["components", "store", "app/styles"]) {
  for (const file of await readdir(dir))
    if (/\.(css|tsx?)$/.test(file)) await copy(dir + "/" + file);
}
const config = JSON.parse(await readFile("tsconfig.json", "utf8"));
config.compilerOptions.paths = {
  "@/lib/session": ["./browser/session.ts"],
  "@/lib/api": ["./browser/runtime.js"],
  ...Object.fromEntries(
    ["useChat", "useDocuments", "useDocumentUpload"].map((name) => [
      "@/lib/hooks/" + name,
      ["./browser/hooks.ts"],
    ]),
  ),
  "@/*": ["./*"],
};
await writeFile(target + "/tsconfig.json", JSON.stringify(config, null, 2));
await writeFile(
  target + "/next.config.mjs",
  'export default {output:"export",outputFileTracingRoot:process.cwd(),experimental:{cpus:1},images:{unoptimized:true}}',
);
await copyFile("browser/vercel.json", target + "/vercel.json");
await copyFile("../LICENSE", target + "/LICENSE");
await writeFile(
  target + "/.vercelignore",
  ".env*\nnode_modules/\n.next/\nout/\nmodels/\npublic/\nnext-env.d.ts\n*.tsbuildinfo\n",
);
console.log("Staged workspace in", target);
