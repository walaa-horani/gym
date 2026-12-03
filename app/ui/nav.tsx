import { logoutAction } from "@/app/actions";
import { can } from "@/lib/auth/policy";
import { getSession } from "@/lib/auth/session";
import { ActionForm } from "./action-form";
import { Brand } from "./brand";
import { CalendarIcon, CardIcon, CheckIcon, PeopleIcon, PersonIcon, TicketIcon } from "./icons";
import { NavLink } from "./nav-link";

// Hiding a link is a convenience only. Every page and action checks access by itself.
export async function Nav() {
  const user = await getSession();
  if (!user) return null;
  return (
    <aside className="flex shrink-0 flex-col gap-5 border-b border-line p-5 md:w-56 md:border-r md:border-b-0 md:py-8 lg:w-64">
      <Brand />
      <nav aria-label="Main" className="flex gap-2 overflow-x-auto md:mt-3 md:flex-col">
        <NavLink href="/classes" icon={<CalendarIcon />}>
          Classes
        </NavLink>
        <NavLink href="/bookings" icon={<TicketIcon />}>
          {can(user, "bookings.create") ? "My bookings" : "Bookings"}
        </NavLink>
        {can(user, "memberships.list") && (
          <NavLink href="/memberships" icon={<CardIcon />}>
            {can(user, "bookings.create") ? "Membership" : "Memberships"}
          </NavLink>
        )}
        {can(user, "gate.mintToken") && (
          <NavLink href="/pass" icon={<CheckIcon />}>
            Gate pass
          </NavLink>
        )}
        {can(user, "users.list") && (
          <NavLink href="/admin" icon={<PeopleIcon />}>
            Users
          </NavLink>
        )}
        <NavLink href="/profile" icon={<PersonIcon />}>
          Profile
        </NavLink>
      </nav>
      <ActionForm action={logoutAction} submit="Sign out" />
    </aside>
  );
}
