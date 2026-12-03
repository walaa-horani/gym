import { Suspense } from "react";
import { PageHeader } from "@/app/ui/page-header";
import { listMemberships } from "@/db/dal/memberships";
import { MEMBERSHIP_STATUS } from "@/db/enums";
import { loadForPage } from "@/lib/http";
import { formatDate } from "@/lib/time";

export default function MembershipsPage() {
  return (
    <>
      <PageHeader eyebrow="Plans" title="Membership" />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Memberships />
      </Suspense>
      <p className="mt-8 text-sm text-muted">To start or renew a membership, please ask at the front desk.</p>
    </>
  );
}

async function Memberships() {
  const memberships = await loadForPage(listMemberships({}));
  const now = new Date();
  if (memberships.length === 0) return <p className="card text-muted">No memberships yet.</p>;
  return (
    <ul className="flex flex-col gap-4">
      {memberships.map((m) => {
        // A lapsed row can still say ACTIVE in the database; the dates decide.
        const label = m.status === MEMBERSHIP_STATUS.ACTIVE && m.endsAt <= now ? MEMBERSHIP_STATUS.EXPIRED : m.status;
        const active = label === MEMBERSHIP_STATUS.ACTIVE;
        return (
          <li key={m.id} className="card flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold capitalize">{m.plan.toLowerCase()}</h2>
              <p className="mt-1 text-sm text-muted">
                {formatDate(m.startsAt)} to {formatDate(m.endsAt)}
              </p>
            </div>
            <p className={`badge ${active ? "border-gold text-gold" : "border-warn text-warn"}`}>{label}</p>
          </li>
        );
      })}
    </ul>
  );
}
