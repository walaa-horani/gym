import "server-only";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { AppError, toPublicError } from "./errors";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Route Handlers: JSON result, or the shared error shape with its real HTTP status. Work that needs
 * its own status returns a Response.
 */
export async function respond(work: () => Promise<unknown>): Promise<Response> {
  try {
    const result = await work();
    if (result instanceof Response) return result;
    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    // Next's own signals (such as "this route cannot be prerendered") are not errors of ours.
    unstable_rethrow(error);
    const { status, body } = toPublicError(error);
    return json(body, status, error instanceof AppError ? error.retryAfter : undefined);
  }
}

export const json = (body: unknown, status: number, retryAfter?: number) =>
  Response.json(body, {
    status,
    headers: retryAfter ? { ...NO_STORE, "Retry-After": String(retryAfter) } : NO_STORE,
  });

/** Pages: signed-out users go to login. Forbidden, malformed and missing all look like a 404. */
export async function loadForPage<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    if (error.code === "UNAUTHENTICATED") redirect("/login");
    notFound();
  }
}
