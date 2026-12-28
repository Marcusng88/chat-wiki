# Browser build

This target exports the original Next.js workspace. It keeps the React panels, Zustand stores, OpenUI renderer and review contract. Run the commands from `frontend/` with Node 22 or 24 and pnpm 10.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm browser:stage
cd .browser-build
pnpm install --frozen-lockfile --ignore-scripts
node browser/assets.mjs
pnpm exec next build --webpack
```

Deploy the staged app with its [Neon endpoint](../../neon/README.md). A static file server alone cannot open a workspace.

## How it works

- `stage.mjs` copies the workspace route and its dependencies into a dedicated build directory. Its TypeScript aliases select local hooks, storage and session handling at build time. It omits the hosted auth routes, proxy, backend, environment files and test data. The original hosted build keeps the auth proxy.
- `storage.js` saves extracted documents, decisions and recent messages in encrypted Neon workspaces. Each save checks the revision. A stale tab must reload before it can write.
- `engine.mjs` segments the original text and records character offsets. It uses word overlap and inverse document frequency for keyword ranking. AI mode adds cosine similarity from normalized MiniLM embeddings. The review key covers every participant, offset and quotation. A changed document set gets a new review.
- `runtime.js` sends actions to the same Zustand store as the hosted agent. OpenUI cards render model output and real source data. Application code selects the component types. The browser never executes model-authored commands.
- `inference.js` runs a single CPU inference worker. The browser caches model files when supported. Embeddings live in memory and rebuild on demand. Model assets come from pinned revisions in `models.mjs`. The build checks the ONNX SHA-256 digests.
- `assets.mjs` packages the runtimes, model files and notices alongside the static export. The app needs a same-origin workspace API.

## Verification

Run `pnpm browser:test` for the retrieval engine and follow the [storage test](../../neon/README.md).
