import { Suspense } from "react";
import { listMemberships } from "@/db/dal/memberships";
import { loadForPage } from "@/lib/http";

export default function MembershipsPage() {
  return (
    <main>
      <h1>Memberships</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <Memberships />
      </Suspense>
    </main>
  );
}

async function Memberships() {
  const memberships = await loadForPage(listMemberships({}));
  return (
    <ul>
      {memberships.map((m) => (
        <li key={m.id}>
          {m.plan}, {m.status}, {m.startsAt.toISOString()} to {m.endsAt.toISOString()}
        </li>
      ))}
    </ul>
  );
}
