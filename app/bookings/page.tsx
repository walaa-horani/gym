import { Suspense } from "react";
import { cancelAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { listBookings } from "@/db/dal/bookings";
import { BOOKING_STATUS } from "@/db/enums";
import { can } from "@/lib/auth/policy";
import { requireSession } from "@/lib/auth/session";
import { loadForPage } from "@/lib/http";

export default function BookingsPage() {
  return (
    <main>
      <h1>Bookings</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <Bookings />
      </Suspense>
    </main>
  );
}

async function Bookings() {
  const user = await loadForPage(requireSession());
  const bookings = await loadForPage(listBookings({}));
  return (
    <ul>
      {bookings.map((b) => (
        <li key={b.id}>
          {b.classTitle}, {b.startsAt.toISOString()}, {b.memberName}, {b.status}
          {b.status === BOOKING_STATUS.CONFIRMED && can(user, "bookings.cancel") && (
            <ActionForm action={cancelAction} submit="Cancel" hidden={{ bookingId: b.id }} />
          )}
        </li>
      ))}
    </ul>
  );
}
