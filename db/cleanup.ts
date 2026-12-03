import { deleteExpiredSessions } from "../lib/auth/session";
import { deleteExpiredGateScanKeys } from "./dal/check-ins";
import { deleteExpiredIdempotencyKeys } from "./dal/idempotency";
import { pool } from "./index";

// Run on a schedule (e.g. hourly). Safe while the app is serving requests, and safe to run twice.
Promise.all([deleteExpiredIdempotencyKeys(), deleteExpiredGateScanKeys(), deleteExpiredSessions()])
  .then(([bookingKeys, scanKeys, sessions]) =>
    console.log(`Deleted ${bookingKeys} booking keys, ${scanKeys} scan keys and ${sessions} sessions, all expired.`),
  )
  .catch((error: Error) => {
    console.error("Cleanup failed:", error.name);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
