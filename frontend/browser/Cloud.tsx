"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { capture, apply, description } from "./cloudData";

const slot = "demo.cloud.v1";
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
    throw Error(
      "Over 260 KB. Keep this workspace on this device or remove some items.",
    );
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
      "Copy changed, expired or full. Restore before saving again, or disconnect.",
    );
  if (response.status === 404)
    throw Error("No copy found. It may have expired.");
  if (response.status === 429)
    throw Error("Too many requests. Retry in one minute.");
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  )
    throw Error("Cloud unavailable. Local work is safe.");
  return response.json();
}
type State = { secret: string; revision: number; expires: string };
const current = (): State | null =>
  JSON.parse(localStorage.getItem(slot) || "null");
let queue: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout>;
function tell(message: string) {
  window.dispatchEvent(new CustomEvent("cloud-status", { detail: message }));
}
function serialize(fn: () => Promise<void>) {
  queue = queue
    .then(fn)
    .catch((error) =>
      tell(
        error?.name === "Error"
          ? error.message
          : "Cloud unavailable. Saved locally.",
      ),
    );
  return queue;
}
async function save() {
  const pending = localStorage.getItem(slot + ".pending");
  const prior = current();
  const secret = prior?.secret || randomKey();
  const { token, key } = await keys(secret);
  const payload = await seal(key, await capture());
  const result = await request({
    token,
    payload,
    op: "save",
    revision: prior?.revision || 0,
  });
  if (!result.revision) throw Error("Cloud unavailable. Saved locally.");
  localStorage.setItem(
    slot,
    JSON.stringify({
      secret,
      revision: result.revision,
      expires: result.expires_at,
    }),
  );
  if (localStorage.getItem(slot + ".pending") === pending)
    localStorage.removeItem(slot + ".pending");
  tell("Saved to Neon");
}
export function changed() {
  if (!localStorage.getItem(slot)) return;
  localStorage.setItem(slot + ".pending", crypto.randomUUID());
  clearTimeout(timer);
  timer = setTimeout(
    () =>
      void serialize(async () => {
        if (current()) await save();
      }),
    1200,
  );
}
async function restore() {
  const entry = current();
  if (
    !entry ||
    !confirm(
      "Replace local data with the last cloud copy? This reloads the page.",
    )
  )
    return;
  const { token, key } = await keys(entry.secret);
  const result = await request({ op: "load", token });
  const value = await unseal(key, result.payload);
  await apply(value);
  localStorage.removeItem(slot + ".pending");
  localStorage.setItem(
    slot,
    JSON.stringify({
      ...entry,
      revision: result.revision,
      expires: result.expires_at,
    }),
  );
  location.replace("/");
}
async function erase() {
  const entry = current();
  if (
    !entry ||
    !confirm(
      "Delete this cloud copy and stop automatic saves? Local data stays here.",
    )
  )
    return;
  const { token } = await keys(entry.secret);
  await request({ op: "erase", token });
  localStorage.removeItem(slot);
  localStorage.removeItem(slot + ".pending");
  tell("Deleted. Saving locally.");
}

export default function Cloud() {
  const ref = useRef<HTMLDialogElement>(null);
  const [ready, setReady] = useState(false);
  const [entry, setEntry] = useState<State | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReady(true);
    if (localStorage.getItem(slot + ".pending")) changed();
    window.addEventListener("workspace-change", changed);
    function update(e: Event) {
      setEntry(current());
      setMessage((e as CustomEvent).detail || "");
    }
    update(new Event("init"));
    window.addEventListener("cloud-status", update);
    return () => {
      window.removeEventListener("cloud-status", update);
      window.removeEventListener("workspace-change", changed);
    };
  }, []);
  async function act(fn: () => Promise<void>) {
    clearTimeout(timer);
    setBusy(true);
    setMessage("Working…");
    await serialize(fn);
    setBusy(false);
    setEntry(current());
    setMessage((v) => (v === "Working…" ? "" : v));
  }
  const button = {
    fontSize: 13,
    padding: "7px 12px",
    border: "1px solid #64748b",
    borderRadius: 8,
    cursor: "pointer",
    background: "transparent",
    color: "inherit",
  };
  return (
    <>
      <button
        type="button"
        style={{
          ...button,
          padding: "4px 8px",
          fontSize: 12,
          whiteSpace: "nowrap",
        }}
        onClick={() => ref.current?.showModal()}
      >
        {entry
          ? message && message !== "Saved to Neon"
            ? "Cloud !"
            : "Cloud ✓"
          : "Cloud"}
      </button>
      {ready &&
        createPortal(
          <dialog
            ref={ref}
            aria-label="Cloud storage"
            style={{
              margin: "auto",
              padding: 22,
              width: "min(420px,92vw)",
              maxHeight: "88vh",
              overflowY: "auto",
              background: "#fff",
              color: "#172336",
              border: "1px solid #94a3b8",
              borderRadius: 16,
              boxShadow: "0 18px 80px #0005",
              font: "14px/1.55 system-ui",
              textAlign: "left",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <strong style={{ fontSize: 18 }}>Cloud storage</strong>
              <button
                type="button"
                style={button}
                onClick={() => ref.current?.close()}
              >
                Close
              </button>
            </div>
            <p style={{ margin: "14px 0" }}>{description}</p>
            <p style={{ marginBottom: 14 }}>
              Reset clears local data only. Delete your cloud copy separately.
              This browser encrypts your copy before sending it to Neon. Changes
              autosave for up to 260 KB. Copies expire seven days after the last
              save. Clearing site data loses your key.
            </p>
            {entry && (
              <p style={{ marginBottom: 12 }}>
                Last saved version {entry.revision} · Expires{" "}
                {new Date(entry.expires).toLocaleString()}
              </p>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                style={{ ...button, background: "#193750", color: "#fff" }}
                disabled={busy}
                onClick={() => act(save)}
              >
                {entry ? "Save now" : "Enable cloud saves"}
              </button>
              {entry && (
                <>
                  <button
                    type="button"
                    style={button}
                    disabled={busy}
                    onClick={() => act(restore)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    style={button}
                    disabled={busy}
                    onClick={() => act(erase)}
                  >
                    Delete cloud copy
                  </button>
                  <button
                    type="button"
                    style={button}
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        if (
                          confirm(
                            "Forget the encryption key? The copy will stay inaccessible until expiry.",
                          )
                        ) {
                          localStorage.removeItem(slot);
                          localStorage.removeItem(slot + ".pending");
                          tell("Saving locally.");
                        }
                      })
                    }
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>

            <p role="status" style={{ marginTop: 10 }}>
              {message}
            </p>
          </dialog>,
          document.body,
        )}
    </>
  );
}
