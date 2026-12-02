import { Suspense } from "react";
import { setRoleAction, setStatusAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { listUsers } from "@/db/dal/users";
import { ROLE, USER_STATUS } from "@/db/enums";
import { loadForPage } from "@/lib/http";

export default function AdminPage() {
  return (
    <main>
      <h1>Users</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <Users />
      </Suspense>
    </main>
  );
}

async function Users() {
  const users = await loadForPage(listUsers({}));
  return (
    <ul>
      {users.map((u) => (
        <li key={u.id}>
          {u.name}, {u.email}, {u.role}, {u.status}
          <ActionForm action={setRoleAction} submit="Set role" hidden={{ userId: u.id }}>
            <select name="role" defaultValue={u.role} aria-label="Role">
              {Object.values(ROLE).map((role) => (
                <option key={role}>{role}</option>
              ))}
            </select>
          </ActionForm>
          <ActionForm action={setStatusAction} submit="Set status" hidden={{ userId: u.id }}>
            <select name="status" defaultValue={u.status} aria-label="Status">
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
