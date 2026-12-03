import { scanAtGate } from "@/db/dal/check-ins";
import type { CheckInOutcome } from "@/db/enums";
import { json, respond } from "@/lib/http";

const STATUS: Record<CheckInOutcome, number> = {
  ALLOWED: 200,
  DENIED_QR_INVALID: 400,
  DENIED_QR_EXPIRED: 410,
  DENIED_REPLAY: 409,
  DENIED_NO_MEMBERSHIP: 403,
  DENIED_FROZEN: 403,
  DENIED_EXPIRED: 403,
  DENIED_ALREADY_CHECKED_IN: 409,
  RATE_LIMITED: 429,
};

/** Body `{ "token": "..." }` with an Idempotency-Key header and a gate key as Bearer token. */
export async function POST(request: Request) {
  return respond(async () => {
    const { retryAfter, ...result } = await scanAtGate(async () => {
      const body: unknown = await request.json().catch(() => null);
      return {
        token: (body as { token?: unknown } | null)?.token,
        idempotencyKey: request.headers.get("idempotency-key"),
      };
    });
    return json(result, STATUS[result.outcome], retryAfter);
  });
}
