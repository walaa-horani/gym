"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

const RETRY_MS = 3_000;

/** Shows the member's QR and replaces it before it expires. */
export function QrPass() {
  const [image, setImage] = useState<string | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let stopped = false;
    let next: ReturnType<typeof setTimeout>;
    let expire: ReturnType<typeof setTimeout>;

    async function refresh() {
      let wait = RETRY_MS;
      try {
        const response = await fetch("/api/gate/token", { cache: "no-store" });
        const body = await response.json();
        if (!response.ok) {
          wait = Number(response.headers.get("retry-after") ?? 0) * 1000 || RETRY_MS;
          throw new Error(body.error.message);
        }
        const code = await QRCode.toDataURL(body.token, { width: 320, margin: 2 });
        if (stopped) return;
        setImage(code);
        setProblem("");
        // Never leave a dead code on screen.
        clearTimeout(expire);
        expire = setTimeout(() => setImage(null), body.expiresInSeconds * 1000);
        wait = body.refreshInSeconds * 1000;
      } catch (error) {
        if (stopped) return;
        setProblem(error instanceof Error ? error.message : "Could not load your code.");
      }
      if (!stopped) next = setTimeout(refresh, wait);
    }

    refresh();
    return () => {
      stopped = true;
      clearTimeout(next);
      clearTimeout(expire);
    };
  }, []);

  return (
    <div className="card flex max-w-sm flex-col items-center gap-4">
      {image ? (
        // A data URL made in the browser: nothing for next/image to optimise.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="Your gate QR code" width={320} height={320} className="rounded-xl" />
      ) : (
        <p className="py-16 text-muted">Loading your code…</p>
      )}
      <p className="text-center text-sm text-muted">Show this at the gate. It changes every few seconds.</p>
      {problem && (
        <p role="alert" className="text-sm text-warn">
          {problem}
        </p>
      )}
    </div>
  );
}
