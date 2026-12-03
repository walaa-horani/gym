import { Suspense } from "react";
import { PageHeader } from "@/app/ui/page-header";
import { listClassBookings } from "@/db/dal/classes";
import { loadForPage } from "@/lib/http";
import { formatClock, formatDate } from "@/lib/time";

type Params = Pick<PageProps<"/classes/[id]">, "params">;

export default function ClassPage({ params }: Params) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Attendees params={params} />
    </Suspense>
  );
}

async function Attendees({ params }: Params) {
  const gymClass = await loadForPage(listClassBookings(await params));
  return (
    <>
      <PageHeader
        eyebrow={`${formatDate(gymClass.startsAt)} · ${formatClock(gymClass.startsAt)}`}
        title={gymClass.title}
      />
      {gymClass.attendees.length === 0 && <p className="card text-muted">No bookings yet.</p>}
      <ul className="flex flex-col gap-3">
        {gymClass.attendees.map((a) => (
          <li key={a.bookingId} className="card py-4">
            {a.memberName}
          </li>
        ))}
      </ul>
    </>
  );
}
