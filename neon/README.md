# Optional Neon storage

The demo uses a separate database and a same-origin Vercel function. Static builds still work locally. Existing visitors choose whether to enable private saves. No background migration reads their browser storage before consent.

1. From the repository root, run `npm ci --prefix neon` and `node neon/test.mjs`. Tests use in-memory PostgreSQL and need no credentials.
2. Configure `DEMO_DATABASE_URL` as a server-only secret. Run `node neon/migrate.mjs` with that secret on the target database. The migration is transactional and repeatable.
3. Run `node browser/stage.mjs <absolute-stage-path>` from `frontend/`.
4. From the repository root, run `node neon/attach.mjs <absolute-stage-path>` and deploy that isolated directory. This bundles the locked driver to `api/workspace.mjs`. Keep all secrets outside the build input. Verify save, restore, deletion and local fallback before assigning the public URL.

The private workspace uses a browser-generated AES-GCM key and a separate derived access token. The server stores a hash of that token, ciphertext, revision and expiry. A write with a stale revision fails. Automatic saves are debounced. Use **Save now** before closing the tab. Data is readable only before expiry. Expired rows are removed on subsequent requests. The function limits request size, accepts only same-origin POST requests and limits each address to 40 requests per minute. It caps live entries at 750 for this low-traffic demo. These limits do not guarantee availability if provider quotas are exhausted.
