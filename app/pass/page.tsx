import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/app/ui/page-header";
import { listCheckIns } from "@/db/dal/check-ins";
import { CHECK_IN_OUTCOME } from "@/db/enums";
import { can } from "@/lib/auth/policy";
import { getSession } from "@/lib/auth/session";
import { loadForPage } from "@/lib/http";
import { formatClock, formatDate } from "@/lib/time";
import { QrPass } from "./qr-pass";

export default function PassPage() {
  return (
    <>
      <PageHeader eyebrow="Entry" title="Gate pass" />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Pass />
      </Suspense>
    </>
  );
}

async function Pass() {
  const user = await getSession();
  if (!user) redirect("/login");
  // Convenience only: the token route checks this again by itself.
  if (!can(user, "gate.mintToken")) notFound();
  const history = await loadForPage(listCheckIns({}));
  return (
    <div className="flex flex-col gap-8">
      <QrPass />
      <section className="max-w-sm">
        <h2 className="font-display text-xl font-semibold">Recent visits</h2>
        {history.length === 0 && <p className="mt-2 text-sm text-muted">None yet.</p>}
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {history.map((entry) => (
            <li key={entry.id} className="flex justify-between gap-4">
              <span className="text-muted">
                {formatDate(entry.createdAt)}, {formatClock(entry.createdAt)}
              </span>
              <span>{entry.outcome === CHECK_IN_OUTCOME.ALLOWED ? "Admitted" : "Refused"}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
