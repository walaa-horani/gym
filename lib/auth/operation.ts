import "server-only";
import type { z } from "zod";
import { AppError } from "@/lib/errors";
import { can, type Action, type SessionUser } from "./policy";
import { assertSameOrigin } from "./request";
import { requireSession } from "./session";

/**
 * The only way to define a protected read or mutation. The order is fixed here so no caller can skip
 * a step: authenticate, authorize, check origin (mutations), validate, execute.
 * `run` must scope its queries with db/dal/scopes.ts and return a minimal DTO.
 */
export function operation<Schema extends z.ZodType, Result>(definition: {
  action: Action;
  mutates: boolean;
  input: Schema;
  run: (user: SessionUser, input: z.output<Schema>) => Promise<Result>;
}) {
  const execute = async (rawInput: unknown): Promise<Result> => {
    const user = await requireSession();
    if (!can(user, definition.action)) throw new AppError("FORBIDDEN");
    if (definition.mutates) await assertSameOrigin();
    const input = definition.input.safeParse(rawInput);
    if (!input.success) throw new AppError("INVALID_INPUT");
    return definition.run(user, input.data);
  };
  return Object.assign(execute, { action: definition.action, mutates: definition.mutates });
}
