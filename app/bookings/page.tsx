import { Suspense } from "react";
import { cancelAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { PageHeader } from "@/app/ui/page-header";
import { listBookings } from "@/db/dal/bookings";
import { BOOKING_STATUS } from "@/db/enums";
import { can } from "@/lib/auth/policy";
import { requireSession } from "@/lib/auth/session";
import { bookingRef } from "@/lib/booking-ref";
import { loadForPage } from "@/lib/http";
import { formatClock, formatDate } from "@/lib/time";

export default function BookingsPage() {
  return (
    <>
      <PageHeader eyebrow="Reservations" title="Bookings" />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Bookings />
      </Suspense>
    </>
  );
}

async function Bookings() {
  const user = await loadForPage(requireSession());
  const bookings = await loadForPage(listBookings({}));
  if (bookings.length === 0) return <p className="card text-muted">No bookings yet.</p>;
  return (
    <ul className="flex flex-col gap-4">
      {bookings.map((b) => {
        const confirmed = b.status === BOOKING_STATUS.CONFIRMED;
        return (
          <li key={b.id} className="card flex flex-wrap items-center gap-x-8 gap-y-4">
            <div className="min-w-48 flex-1">
              <h2 className="font-display text-xl font-semibold">{b.classTitle}</h2>
              <p className="mt-1 text-sm text-muted">
                {formatDate(b.startsAt)} · {formatClock(b.startsAt)}
                {b.location && ` · ${b.location}`}
              </p>
              <p className="mt-1 text-xs text-muted">
                Ref {bookingRef(b.id)} · {b.memberName}
              </p>
            </div>
            <p className={`badge ${confirmed ? "border-gold text-gold" : "border-dim text-silver"}`}>{b.status}</p>
            {confirmed && can(user, "bookings.cancel") && (
              <ActionForm action={cancelAction} submit="Cancel" hidden={{ bookingId: b.id }} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
