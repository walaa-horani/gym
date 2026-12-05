import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { PageHeader } from "@/app/ui/page-header";
import { listUpcomingClasses } from "@/db/dal/classes";
import { listMemberships } from "@/db/dal/memberships";
import { MEMBERSHIP_STATUS } from "@/db/enums";
import { can } from "@/lib/auth/policy";
import { requireSession } from "@/lib/auth/session";
import { bookingRef } from "@/lib/booking-ref";
import { loadForPage } from "@/lib/http";
import { addDays, dayOf, daysBetween, formatClock, minutesBetween, weekdayOf } from "@/lib/time";
import { BookSeat } from "./book-seat";

type Search = Pick<PageProps<"/classes">, "searchParams">;

export default function ClassesPage({ searchParams }: Search) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Schedule searchParams={searchParams} />
    </Suspense>
  );
}

const MAX_DAYS_AHEAD = 365;
const searchInput = z.object({ day: z.iso.date() });

async function Schedule({ searchParams }: Search) {
  const user = await loadForPage(requireSession());
  const books = can(user, "bookings.create");

  // A missing, malformed, past or far-off day falls back to today.
  const today = dayOf(new Date());
  const search = searchInput.safeParse(await searchParams);
  const offset = search.success ? daysBetween(today, search.data.day) : 0;
  const day = search.success && offset >= 0 && offset <= MAX_DAYS_AHEAD ? search.data.day : today;

  const classes = await loadForPage(listUpcomingClasses({ day }));
  return (
    <>
      <PageHeader eyebrow={`${user.role} · Class schedule`} title={books ? "Reserve your session" : "Class schedule"}>
        {books && <MembershipPill />}
      </PageHeader>
      <DayStrip today={today} selected={day} />
      {classes.length === 0 && <p className="card text-muted">No upcoming classes on this day.</p>}
      <ul className="flex flex-col gap-4">
        {classes.map((c) => (
          <li key={c.id} className="card flex flex-wrap items-center gap-x-8 gap-y-5">
            <div className="w-24">
              <p className="font-display text-3xl font-medium">{formatClock(c.startsAt)}</p>
              <p className="mt-1 text-sm text-muted">{minutesBetween(c.startsAt, c.endsAt)} min</p>
            </div>
            <div className="min-w-48 flex-1">
              <h2 className="font-display text-xl font-semibold">{c.title}</h2>
              <p className="mt-1 text-sm text-muted">
                Coach {c.trainerName}
                {c.location && ` · ${c.location}`}
              </p>
            </div>
            <Seats capacity={c.capacity} booked={c.booked} />
            {books && (
              <BookSeat
                classId={c.id}
                title={c.title}
                full={c.booked >= c.capacity}
                bookingRef={c.myBookingId && bookingRef(c.myBookingId)}
              />
            )}
            {can(user, "classes.listBookings") && (
              <Link href={`/classes/${c.id}`} className="btn btn-quiet w-full lg:w-52">
                Attendees
              </Link>
            )}
          </li>
        ))}
      </ul>
      {books && (
        <p className="mt-8 max-w-2xl text-sm text-muted">
          Each booking request carries its own unique key, so a double tap or a network retry never reserves a second
          seat.
        </p>
      )}
      {books && <p className="mt-2 max-w-2xl text-sm text-muted">Bookings close when the class starts.</p>}
    </>
  );
}

function Seats({ capacity, booked }: { capacity: number; booked: number }) {
  const left = Math.max(capacity - booked, 0);
  const [label, text, bar] =
    left === 0
      ? ["Fully booked", "text-muted", "bg-dim"]
      : left === 1
        ? ["Last seat available", "text-gold", "bg-gold"]
        : [`${left} of ${capacity} seats left`, "", "bg-silver"];
  return (
    <div className="w-full sm:w-64">
      <p className={`text-sm font-medium ${text}`}>{label}</p>
      <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${((capacity - left) / capacity) * 100}%` }} />
      </div>
    </div>
  );
}

/** Seven days starting today, or a later block of seven that contains the selected day. */
function DayStrip({ today, selected }: { today: string; selected: string }) {
  const week = Math.floor(daysBetween(today, selected) / 7);
  const first = addDays(today, week * 7);
  const tile = "flex min-w-18 flex-col items-center justify-center rounded-2xl border px-4 py-3";
  const idle = `${tile} border-line bg-surface hover:border-dim`;
  return (
    <nav aria-label="Day" className="-mx-1 mb-8 flex gap-3 overflow-x-auto p-1">
      {week > 0 && (
        <Link href={`/classes?day=${addDays(first, -7)}`} aria-label="Previous 7 days" className={idle}>
          ←
        </Link>
      )}
      {Array.from({ length: 7 }, (_, i) => addDays(first, i)).map((day) => (
        <Link
          key={day}
          href={`/classes?day=${day}`}
          aria-current={day === selected ? "date" : undefined}
          className={day === selected ? `${tile} border-gold bg-gold text-background` : idle}
        >
          <span className="text-xs tracking-widest uppercase">{weekdayOf(day)}</span>
          <span className="font-display text-xl font-semibold">{Number(day.slice(-2))}</span>
        </Link>
      ))}
      <Link href={`/classes?day=${addDays(first, 7)}`} aria-label="Next 7 days" className={idle}>
        →
      </Link>
    </nav>
  );
}

/** Information only. The booking transaction checks the membership again by itself. */
async function MembershipPill() {
  const now = new Date();
  const memberships = await loadForPage(listMemberships({}));
  const current = memberships.find(
    (m) => m.status === MEMBERSHIP_STATUS.ACTIVE && m.startsAt <= now && m.endsAt > now,
  );
  return (
    <p className="flex items-center gap-3 rounded-full border border-line bg-surface px-5 py-3 text-sm">
      <span aria-hidden className={`size-2 rounded-full ${current ? "bg-gold" : "bg-warn"}`} />
      {current && <span className="font-semibold capitalize">{current.plan.toLowerCase()}</span>}
      <span className="text-muted">{current ? "Active membership" : "No active membership"}</span>
    </p>
  );
}
