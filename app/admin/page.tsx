import { Suspense } from "react";
import { revokeGateAction, setRoleAction, setStatusAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { NewGateForm } from "@/app/ui/new-gate-form";
import { PageHeader } from "@/app/ui/page-header";
import { listGates } from "@/db/dal/gates";
import { listUsers } from "@/db/dal/users";
import { ROLE, USER_STATUS } from "@/db/enums";
import { loadForPage } from "@/lib/http";

export default function AdminPage() {
  return (
    <>
      <PageHeader eyebrow="Administration" title="Users" />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Users />
      </Suspense>
      <Suspense fallback={null}>
        <Gates />
      </Suspense>
    </>
  );
}

async function Users() {
  const users = await loadForPage(listUsers({}));
  return (
    <ul className="flex flex-col gap-4">
      {users.map((u) => (
        <li key={u.id} className="card flex flex-wrap items-center gap-x-8 gap-y-4">
          <div className="min-w-48 flex-1">
            <h2 className="font-display text-lg font-semibold">{u.name}</h2>
            <p className="mt-1 text-sm break-all text-muted">{u.email}</p>
            <p className="mt-1 text-xs text-muted">
              {u.role} · {u.status}
            </p>
          </div>
          <ActionForm action={setRoleAction} submit="Set role" hidden={{ userId: u.id }}>
            <select name="role" defaultValue={u.role} aria-label={`Role of ${u.name}`} className="field w-auto">
              {Object.values(ROLE).map((role) => (
                <option key={role}>{role}</option>
              ))}
            </select>
          </ActionForm>
          <ActionForm action={setStatusAction} submit="Set status" hidden={{ userId: u.id }}>
            <select name="status" defaultValue={u.status} aria-label={`Status of ${u.name}`} className="field w-auto">
              {Object.values(USER_STATUS).map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </ActionForm>
        </li>
      ))}
    </ul>
  );
}

async function Gates() {
  const gates = await loadForPage(listGates({}));
  return (
    <section className="card mt-8 flex flex-col gap-4">
      <h2 className="font-display text-xl font-semibold">Gate devices</h2>
      <ul className="flex flex-col gap-2">
        {gates.map((gate) => (
          <li key={gate.id} className="flex flex-wrap items-center justify-between gap-4">
            <span>{gate.name}</span>
            {gate.revokedAt ? (
              <span className="text-sm text-muted">Revoked</span>
            ) : (
              <ActionForm action={revokeGateAction} submit="Revoke" hidden={{ gateId: gate.id }} />
            )}
          </li>
        ))}
      </ul>
      <NewGateForm />
    </section>
  );
}
