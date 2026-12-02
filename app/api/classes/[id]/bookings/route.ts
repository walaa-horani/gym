import { listClassBookings } from "@/db/dal/classes";
import { respond } from "@/lib/http";

export async function GET(_: Request, { params }: RouteContext<"/api/classes/[id]/bookings">) {
  return respond(async () => listClassBookings(await params));
}
