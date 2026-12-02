import { Suspense } from "react";
import { listClassBookings } from "@/db/dal/classes";
import { loadForPage } from "@/lib/http";

export default function ClassPage({ params }: PageProps<"/classes/[id]">) {
  return (
    <main>
      <Suspense fallback={<p>Loading…</p>}>
        <Attendees params={params} />
      </Suspense>
    </main>
  );
}

async function Attendees({ params }: Pick<PageProps<"/classes/[id]">, "params">) {
  const gymClass = await loadForPage(listClassBookings(await params));
  return (
    <>
      <h1>{gymClass.title}</h1>
      <ul>
        {gymClass.attendees.map((a) => (
          <li key={a.bookingId}>{a.memberName}</li>
        ))}
      </ul>
    </>
  );
}
