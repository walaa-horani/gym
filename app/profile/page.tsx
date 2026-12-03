import { Suspense } from "react";
import { PageHeader } from "@/app/ui/page-header";
import { getProfile } from "@/db/dal/users";
import { loadForPage } from "@/lib/http";
import { formatDate } from "@/lib/time";

export default function ProfilePage() {
  return (
    <>
      <PageHeader eyebrow="Account" title="Profile" />
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Profile />
      </Suspense>
    </>
  );
}

async function Profile() {
  const profile = await loadForPage(getProfile({}));
  const rows = [
    ["Name", profile.name],
    ["Email", profile.email],
    ["Role", profile.role],
    ["Joined", formatDate(profile.createdAt)],
  ];
  return (
    <dl className="card grid max-w-xl gap-x-6 gap-y-4 sm:grid-cols-[8rem_1fr]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
