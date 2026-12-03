import { mintGateToken } from "@/db/dal/check-ins";
import { respond } from "@/lib/http";

/** A fresh QR token for the signed-in member. */
export async function GET() {
  return respond(() => mintGateToken({}));
}
