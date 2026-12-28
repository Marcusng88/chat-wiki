const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (arr: Uint8Array) => {
  let s = "";
  for (let i = 0; i < arr.length; i += 8192)
    s += String.fromCharCode(...arr.subarray(i, i + 8192));
  return btoa(s);
};
async function keys(secret: string) {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Invalid key.");
  const raw = Uint8Array.from(secret.match(/../g)!, (h) => parseInt(h, 16));
  const token = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", raw)),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  return { token, key };
}
async function seal(key: CryptoKey, value: unknown) {
  const plain = new TextEncoder().encode(JSON.stringify(value));
  if (plain.length > 260000)
    throw Error("Over 260 KB. Remove some items before saving.");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plain,
  );
  const data = new Uint8Array(12 + encrypted.byteLength);
  data.set(iv);
  data.set(new Uint8Array(encrypted), 12);
  return encode(data);
}
async function unseal(key: CryptoKey, payload: string) {
  const data = bytes(payload);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12) },
    key,
    data.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
async function request(body: object) {
  const response = await fetch("/api/workspace", {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json", "X-Workspace": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 409)
    throw Error(
      "Workspace changed, expired or full. Reload to get the latest version.",
    );
  if (
    response.status === 404 &&
    "op" in body &&
    body.op === "load" &&
    response.headers.get("content-type")?.includes("application/json") &&
    (await response.clone().json()).error === 404
  )
    return null;
  if (response.status === 404)
    throw Error("No copy found. It may have expired.");
  if (response.status === 429)
    throw Error("Too many requests. Retry in one minute.");
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  )
    throw Error("Cloud unavailable. Please retry.");
  return response.json();
}
// Only this profile's random decryption key survives locally. All workspace
// contents are loaded from Neon before the application can read or write.
type Contents = Record<string, unknown>;
let contents: Contents = {};
let revision = 0;
let currentSecret = "";
let connection: Promise<void> | undefined;
let version = 0,
  acknowledged = 0;
let flight: Promise<void> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let state = "Opening workspace…";
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const status = () => state;
function report(value: string) {
  state = value;
  for (const notify of listeners) notify();
}
const failed = (e: unknown) =>
  e instanceof Error && e.name === "Error"
    ? e.message
    : "Connection interrupted. Retry to save.";
const slot = "demo.cloud.v1";
function identify() {
  const old = JSON.parse(localStorage.getItem(slot) || "null");
  const secret = old?.secret || randomKey();
  if (!/^[a-f0-9]{64}$/.test(secret))
    throw Error("Cannot open this guest key.");
  localStorage.setItem(slot, JSON.stringify({ secret }));
  return secret;
}
function assertCurrent() {
  if (
    JSON.parse(localStorage.getItem(slot) || "null")?.secret !== currentSecret
  )
    throw Error("This workspace changed. Reload the page.");
}
async function connect() {
  currentSecret = identify();
  const { token, key } = await keys(currentSecret);
  const response = await request({ op: "load", token });
  if (response === null) {
    const payload = await seal(key, {});
    const created = await request({ op: "save", token, payload, revision: 0 });
    revision = created.revision;
    contents = {};
  } else {
    contents = await unseal(key, response.payload);
    revision = response.revision;
  }
  if (
    !Number.isSafeInteger(revision) ||
    revision <= 0 ||
    !contents ||
    typeof contents !== "object"
  )
    throw Error("Invalid workspace response.");
  assertCurrent();
  report("Saved");
  window.addEventListener("beforeunload", (ev) => {
    if (version !== acknowledged) {
      ev.preventDefault();
      ev.returnValue = true;
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && version !== acknowledged) void retry();
  });
}
export function boot() {
  if (!connection)
    connection = (async () => {
      if (navigator.locks) await navigator.locks.request(slot, connect);
      else await connect();
    })().catch((e) => {
      connection = undefined;
      report(failed(e));
      throw e;
    });
  return connection;
}
export function get<T>(name: string): T | undefined {
  return contents[name] as T | undefined;
}
export function set(name: string, value: unknown) {
  if (!revision) throw Error("Workspace is still opening.");
  if (contents[name] === value) return;
  if (value === undefined) delete contents[name];
  else contents[name] = value;
  version++;
  report("Saving…");
  clearTimeout(timer);
  timer = setTimeout(() => void retry(), 350);
}
async function drain() {
  while (acknowledged < version) {
    assertCurrent();
    const { token, key } = await keys(currentSecret);
    const target = version;
    const payload = await seal(key, contents);
    const result = await request({ op: "save", token, payload, revision });
    if (result.revision !== revision + 1)
      throw Error("Save could not be verified. Reload to check.");
    revision = result.revision;
    acknowledged = target;
  }
  report("Saved");
}
export async function flush(): Promise<void> {
  clearTimeout(timer);
  if (!flight && version > acknowledged) {
    report("Saving…");
    flight = drain()
      .catch((e) => {
        report(failed(e));
        throw e;
      })
      .finally(() => {
        flight = undefined;
      });
  }
  await flight;
  if (acknowledged < version) await flush();
}
export async function retry() {
  try {
    await flush();
  } catch {
    /* The persistent error banner offers retry. */
  }
}
export async function resetWorkspace() {
  clearTimeout(timer);
  try {
    await flight?.catch(() => {});
    assertCurrent();
    const { token } = await keys(currentSecret);
    await request({ op: "erase", token });
    localStorage.removeItem(slot);
    acknowledged = version;
    location.replace("/");
  } catch (e) {
    report(failed(e));
  }
}
export const workspace = {
  getItem: (key: string) => get<string>(key) ?? null,
  setItem: (key: string, value: string) => set(key, value),
  removeItem: (key: string) => set(key, undefined),
};
