import { getMembership } from "@/db/dal/memberships";
import { respond } from "@/lib/http";

export async function GET(_: Request, { params }: RouteContext<"/api/memberships/[id]">) {
  return respond(async () => getMembership(await params));
}
