import { getGateHealth } from "@/db/dal/gates";
import { respond } from "@/lib/http";

/** Whether this instance is running without Redis. */
export async function GET() {
  return respond(() => getGateHealth({}));
}
