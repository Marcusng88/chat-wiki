"use client";
import {
  useSyncExternalStore,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import { boot, retry, subscribe, status } from "./cloudData";

export function Workspace({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const message = useSyncExternalStore(
    subscribe,
    status,
    () => "Opening workspace…",
  );
  function start() {
    setError(false);
    boot().then(
      () => setReady(true),
      () => setError(true),
    );
  }
  useEffect(() => {
    start();
  }, []);
  if (!ready)
    return (
      <main
        style={{
          minHeight: "80vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          textAlign: "center",
          font: "15px system-ui",
        }}
      >
        <div role={error ? "alert" : "status"}>
          {error
            ? "Can't open your workspace. Check your connection and allow site data."
            : "Opening workspace…"}
          {error && (
            <button
              style={{
                display: "block",
                margin: "12px auto",
                textDecoration: "underline",
              }}
              onClick={start}
            >
              Try again
            </button>
          )}
        </div>
      </main>
    );
  return (
    <>
      {children}
      {message !== "Saved" && message !== "Saving…" && (
        <div
          role="alert"
          style={{
            position: "fixed",
            zIndex: 99999,
            bottom: 12,
            left: "50%",
            transform: "translateX(-50%)",
            maxWidth: "94vw",
            width: "max-content",
            borderRadius: 10,
            padding: "10px 14px",
            background: "#491e18",
            color: "#fff",
            fontSize: 14,
          }}
        >
          Changes unsaved. {message}{" "}
          <button
            onClick={() => void retry()}
            style={{ textDecoration: "underline" }}
          >
            Retry
          </button>
        </div>
      )}
    </>
  );
}
export default function Cloud() {
  const message = useSyncExternalStore(
    subscribe,
    status,
    () => "Opening workspace…",
  );
  return (
    <span
      data-workspace-status=""
      role="status"
      title="Encrypted guest workspace on Neon. Expires after seven days without a save."
      style={{ fontSize: 11, whiteSpace: "nowrap", opacity: 0.86 }}
    >
      {message === "Saved"
        ? "Cloud saved"
        : message === "Saving…"
          ? message
          : "Unsaved"}
    </span>
  );
}
