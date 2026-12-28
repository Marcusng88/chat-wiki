# Neon workspace storage

The deployment requires a same-origin Vercel function. Visitors load and save automatically. The app never imports previous device-only data. Existing encrypted workspaces reuse their original key.

1. From the repository root, run `npm ci --prefix neon` and `node neon/test.mjs`. Tests use in-memory PostgreSQL and need no credentials.
2. Configure `DEMO_DATABASE_URL` as a server-only secret. Run `node neon/migrate.mjs` with that secret on the target database. The migration is transactional and repeatable.
3. Run `node browser/stage.mjs <absolute-stage-path>` from `frontend/`.
4. From the repository root, run `node neon/attach.mjs <absolute-stage-path>` and deploy that isolated directory. This bundles the locked driver to `api/workspace.mjs`. Keep all secrets outside the build input. Verify automatic save, reload, reset and network failure handling before assigning the public URL.

The private workspace uses a browser-generated AES-GCM key and a separate derived access token. The server stores a hash of that token, ciphertext, revision and expiry. A write with a stale revision fails. Automatic saves are debounced. Wait for pending writes before closing the tab. Data is readable only before expiry. Expired rows are removed on subsequent requests. The function limits request size, accepts only same-origin POST requests and limits each address to 40 requests per minute. It caps live entries at 750 for this low-traffic demo. These limits do not guarantee availability if provider quotas are exhausted.

## Check the live app

Use a disposable browser profile. Change one item, wait until the save completes and reload. Verify the change survives. Another profile should receive a separate workspace. Block the workspace request and reload. Check that the app offers a retry and does not start with an empty local workspace. Reconnect, retry and check the original data. Reset only the disposable workspace.
