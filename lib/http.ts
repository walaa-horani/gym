import "server-only";
import { notFound, redirect } from "next/navigation";
import { AppError, toPublicError } from "./errors";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Route Handlers: JSON result, or the shared error shape with its real HTTP status. */
export async function respond(work: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await work(), { headers: NO_STORE });
  } catch (error) {
    const { status, body } = toPublicError(error);
    return Response.json(body, { status, headers: NO_STORE });
  }
}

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
