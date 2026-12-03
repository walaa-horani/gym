import { PageHeader } from "@/app/ui/page-header";
import { Scanner } from "./scanner";

// A static shell with no data. Every scan is authorized by the gate key at the route handler.
export default function GatePage() {
  return (
    <>
      <PageHeader eyebrow="Front door" title="Gate" />
      <Scanner />
    </>
  );
}
