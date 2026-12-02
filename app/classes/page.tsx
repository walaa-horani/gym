import Link from "next/link";
import { Suspense } from "react";
import { bookAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { listUpcomingClasses } from "@/db/dal/classes";
import { can } from "@/lib/auth/policy";
import { requireSession } from "@/lib/auth/session";
import { loadForPage } from "@/lib/http";

export default function ClassesPage() {
  return (
    <main>
      <h1>Upcoming classes</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <Classes />
      </Suspense>
    </main>
  );
}

async function Classes() {
  const user = await loadForPage(requireSession());
  const classes = await loadForPage(listUpcomingClasses({}));
  return (
    <ul>
      {classes.map((c) => (
        <li key={c.id}>
          {c.title} with {c.trainerName}, {c.startsAt.toISOString()}, {c.booked}/{c.capacity} booked
          {can(user, "classes.listBookings") && <Link href={`/classes/${c.id}`}> Attendees</Link>}
          {can(user, "bookings.create") && (
            <ActionForm action={bookAction} submit="Book" hidden={{ classId: c.id }} />
          )}
        </li>
      ))}
    </ul>
  );
}
