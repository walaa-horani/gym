import { deleteExpiredIdempotencyKeys } from "./dal/idempotency";
import { pool } from "./index";

// Run on a schedule (e.g. hourly). Safe while the app is serving bookings, and safe to run twice.
deleteExpiredIdempotencyKeys()
  .then((count) => console.log(`Deleted ${count} expired idempotency keys.`))
  .catch((error: Error) => {
    console.error("Cleanup failed:", error.name);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
