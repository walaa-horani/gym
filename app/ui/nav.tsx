import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { can } from "@/lib/auth/policy";
import { getSession } from "@/lib/auth/session";
import { ActionForm } from "./action-form";

// Hiding a link is a convenience only. Every page and action checks access by itself.
export async function Nav() {
  const user = await getSession();
  if (!user) return <Link href="/login">Sign in</Link>;
  return (
    <nav className="flex flex-wrap items-center gap-4">
      <span>
        {user.name} ({user.role})
      </span>
      <Link href="/classes">Classes</Link>
      <Link href="/bookings">Bookings</Link>
      {can(user, "memberships.list") && <Link href="/memberships">Memberships</Link>}
      {can(user, "users.list") && <Link href="/admin">Users</Link>}
      <ActionForm action={logoutAction} submit="Sign out" />
    </nav>
  );
}
