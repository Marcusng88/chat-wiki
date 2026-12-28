# Browser build

This target exports the original Next.js workspace. It keeps the React panels, Zustand stores, OpenUI renderer and review contract. Run the commands from `frontend/` with Node 22 or 24 and pnpm 10.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm browser:stage
cd .browser-build
pnpm install --frozen-lockfile --ignore-scripts
node browser/assets.mjs
pnpm exec next build --webpack
node browser/serve.mjs
```

Open [the loopback server](http://127.0.0.1:4173). The first build needs the npm registry and Hugging Face. After that you can serve the generated `out/` directory offline. Keep the same browser profile and origin to retain the library. The local server listens on loopback only.

## How it works

- `stage.mjs` copies the workspace route and its dependencies into a dedicated build directory. Its TypeScript aliases select local hooks, storage and session handling at build time. It omits the hosted auth routes, proxy, backend, environment files and test data. The original hosted build keeps the auth proxy.
- `storage.js` stores extracted documents, decisions and the latest 30 user or assistant messages in a SQLite database. The browser stores the SQLite snapshot and imported files together in IndexedDB. A stale tab cannot overwrite a newer revision. Refresh a stale tab to load the current state.
- `engine.mjs` segments the original text and records character offsets. It uses word overlap and inverse document frequency for keyword ranking. AI mode adds cosine similarity from normalized MiniLM embeddings. The review key covers every participant, offset and quotation. A changed document set gets a new review.
- `runtime.js` sends actions to the same Zustand store as the hosted agent. OpenUI cards render model output and real source data. Application code selects the component types. The browser never executes model-authored commands.
- `inference.js` runs a single CPU inference worker. The browser caches model files when supported. Embeddings live in memory and rebuild on demand. Model assets come from pinned revisions in `models.mjs`. The build checks the ONNX SHA-256 digests.
- `assets.mjs` packages the runtimes, model files and notices alongside the static export. No hosted chat, storage or inference endpoint is needed.

## Verification

In another terminal from `frontend/`, run the checks below. The end-to-end test uses a disposable Chrome profile. Change `CHROME_CHANNEL` to select another installed Playwright channel.

```sh
pnpm browser:test
node browser/e2e.mjs http://127.0.0.1:4173/ --formats
```

The browser tests compare the selected date and a new access code against generated answers. They open each citation, compare highlighted text, check a second isolated context, reload, search and reset. The optional format checks use synthetic PDF, slide XML and image fixtures. The slide fixture covers extraction of the text nodes only.
