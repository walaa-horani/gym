"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";

const STORAGE_KEY = "gym-gate-key";
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function saveGateKey(key: string | null) {
  if (key) localStorage.setItem(STORAGE_KEY, key);
  else localStorage.removeItem(STORAGE_KEY);
  listeners.forEach((listener) => listener());
}

type Answer =
  | { outcome: string; reason: string; firstName: string | null }
  | { error: { message: string } };

/** For a USB or Bluetooth QR reader, which types the code and presses Enter. */
export function Scanner() {
  const gateKey = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(STORAGE_KEY),
    () => null,
  );
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  // One idempotency key per attempt: kept only while no decision has arrived, so a retry cannot admit
  // twice. Dropped after a decision, or the same code shown again would repeat a stored ALLOWED.
  const attempt = useRef<{ token: string; key: string } | null>(null);

  function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = String(new FormData(event.currentTarget).get("gateKey")).trim();
    if (key) saveGateKey(key);
  }

  async function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get("token")).trim();
    if (!token || busy || !gateKey) return;
    if (attempt.current?.token !== token) attempt.current = { token, key: crypto.randomUUID() };
    setBusy(true);
    setAnswer(null);
    try {
      const response = await fetch("/api/gate/scans", {
        method: "POST",
        headers: {
          authorization: `Bearer ${gateKey}`,
          "content-type": "application/json",
          "idempotency-key": attempt.current.key,
        },
        body: JSON.stringify({ token }),
      });
      const body: Answer = await response.json();
      setAnswer(body);
      if ("outcome" in body) {
        attempt.current = null;
        form.reset();
      } else {
        // Selected, so the next scan replaces the text and Enter retries it.
        form.querySelector("input")?.select();
      }
    } catch {
      setAnswer({ error: { message: "No connection. Press Enter to try again." } });
      form.querySelector("input")?.select();
    } finally {
      setBusy(false);
    }
  }

  if (!gateKey) {
    return (
      <form onSubmit={pair} className="card flex max-w-xl flex-col gap-3">
        <label htmlFor="gateKey" className="text-sm text-muted">
          Gate key (an administrator creates it under Users)
        </label>
        <input id="gateKey" name="gateKey" type="password" autoComplete="off" className="field" />
        <button className="btn btn-gold self-start">Save on this device</button>
      </form>
    );
  }

  const allowed = answer !== null && "outcome" in answer && answer.outcome === "ALLOWED";
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <form onSubmit={scan} className="card flex flex-col gap-3">
        <label htmlFor="token" className="text-sm text-muted">
          Scan the member&apos;s code
        </label>
        <input id="token" name="token" autoFocus autoComplete="off" className="field" />
        <button disabled={busy} className="btn btn-gold self-start">
          Check in
        </button>
      </form>
      <div role="status" aria-live="assertive">
        {answer && (
          <div className={`card ${allowed ? "border-gold" : "border-warn"}`}>
            {"outcome" in answer ? (
              <>
                <p className={`badge ${allowed ? "border-gold text-gold" : "border-warn text-warn"}`}>
                  {answer.outcome.replaceAll("_", " ")}
                </p>
                {answer.firstName && <p className="mt-3 font-display text-2xl font-semibold">{answer.firstName}</p>}
                <p className="mt-2 text-muted">{answer.reason}</p>
              </>
            ) : (
              <p className="text-warn">{answer.error.message}</p>
            )}
          </div>
        )}
      </div>
      <button type="button" onClick={() => saveGateKey(null)} className="btn btn-quiet self-start">
        Forget the gate key
      </button>
    </div>
  );
}
