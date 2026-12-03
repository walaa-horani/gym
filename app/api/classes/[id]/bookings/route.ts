import { createBooking } from "@/db/dal/bookings";
import { listClassBookings } from "@/db/dal/classes";
import { respond } from "@/lib/http";

export async function GET(_: Request, { params }: RouteContext<"/api/classes/[id]/bookings">) {
  return respond(async () => listClassBookings(await params));
}

/** Books the signed-in member into this class. Reads no body: the member always comes from the session. */
export async function POST(request: Request, { params }: RouteContext<"/api/classes/[id]/bookings">) {
  return respond(async () =>
    createBooking({ classId: (await params).id, idempotencyKey: request.headers.get("idempotency-key") }),
  );
}
