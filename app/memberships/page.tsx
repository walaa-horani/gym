import { Suspense } from "react";
import { freezeAction, renewAction, unfreezeAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { PageHeader } from "@/app/ui/page-header";
import { listMemberships } from "@/db/dal/memberships";
import { MEMBERSHIP_STATUS } from "@/db/enums";
import { can } from "@/lib/auth/policy";
import { getSession } from "@/lib/auth/session";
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
  // Shows or hides the buttons only. Each action checks the role by itself.
  const user = await getSession();
  const manage = user !== null && can(user, "memberships.freeze");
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
              {manage && <p className="mt-1 text-sm">{m.memberName}</p>}
              <p className="mt-1 text-sm text-muted">
                {formatDate(m.startsAt)} to {formatDate(m.endsAt)}
              </p>
            </div>
            <p className={`badge ${active ? "border-gold text-gold" : "border-warn text-warn"}`}>{label}</p>
            {manage && (
              <div className="flex flex-wrap gap-2">
                {active && <ActionForm action={freezeAction} submit="Freeze" hidden={{ membershipId: m.id }} />}
                {m.status === MEMBERSHIP_STATUS.FROZEN && (
                  <ActionForm action={unfreezeAction} submit="Unfreeze" hidden={{ membershipId: m.id }} />
                )}
                {(m.status === MEMBERSHIP_STATUS.ACTIVE || m.status === MEMBERSHIP_STATUS.EXPIRED) && (
                  <ActionForm
                    action={renewAction}
                    submit="Renew"
                    hidden={{ membershipId: m.id, expectedEndsAt: m.endsAt.toISOString() }}
                  />
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
