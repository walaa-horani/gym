import { getBooking } from "@/db/dal/bookings";
import { respond } from "@/lib/http";

export async function GET(_: Request, { params }: RouteContext<"/api/bookings/[id]">) {
  return respond(async () => getBooking(await params));
}
