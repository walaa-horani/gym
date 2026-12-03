const STATUS = {
  INVALID_INPUT: 400,
  INVALID_CREDENTIALS: 401,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  BAD_ORIGIN: 403,
  NOT_FOUND: 404,
  CLASS_UNAVAILABLE: 409,
  SEAT_TAKEN: 409,
  ALREADY_BOOKED: 409,
  MEMBERSHIP_INVALID: 409,
  CANCELLATION_CLOSED: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  MEMBERSHIP_STATE_CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  GATE_BUSY: 503,
} as const;

const MESSAGE: Record<ErrorCode, string> = {
  INVALID_INPUT: "The request is invalid.",
  INVALID_CREDENTIALS: "Incorrect email or password.",
  UNAUTHENTICATED: "Please sign in.",
  FORBIDDEN: "You are not allowed to do this.",
  BAD_ORIGIN: "The request was blocked.",
  NOT_FOUND: "Not found.",
  CLASS_UNAVAILABLE: "This class can no longer be booked.",
  SEAT_TAKEN: "This class is full.",
  ALREADY_BOOKED: "You already have a booking for this class.",
  MEMBERSHIP_INVALID: "You need an active membership that covers this class.",
  CANCELLATION_CLOSED: "It is too late to cancel this booking.",
  IDEMPOTENCY_KEY_REUSED: "This request key was already used for something else.",
  RATE_LIMITED: "Too many attempts. Try again later.",
  INTERNAL: "Something went wrong.",
  MEMBERSHIP_STATE_CONFLICT: "The membership has changed or cannot do this. Reload and try again.",
  GATE_BUSY: "The system is busy. Scan again.",
};

export type ErrorCode = keyof typeof STATUS;
export type ErrorBody = { error: { code: ErrorCode; message: string } };

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    /** Seconds, sent as Retry-After. */
    readonly retryAfter?: number,
  ) {
    super(MESSAGE[code]);
    this.status = STATUS[code];
  }
}

/** Turns any thrown value into the one public error shape. Unknown errors never reach the client. */
export function toPublicError(error: unknown): { status: number; body: ErrorBody } {
  const known = error instanceof AppError ? error : new AppError("INTERNAL");
  if (known !== error) {
    // Name and code only. Database error messages contain query parameters (emails, hashes).
    const { name, cause } = error instanceof Error ? error : new Error();
    console.error("Unhandled error", name, (cause as { code?: string } | undefined)?.code ?? "");
  }
  return { status: known.status, body: { error: { code: known.code, message: known.message } } };
}
