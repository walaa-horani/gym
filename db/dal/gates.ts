import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { AUDIT_ACTION } from "@/db/enums";
import { auditLog, gateDevices } from "@/db/schema";
import { hashGateKey, newGateKey } from "@/lib/auth/gate";
import { operation } from "@/lib/auth/operation";
import { AppError } from "@/lib/errors";
import { redisHealth } from "@/lib/redis-guard";

export const listGates = operation({
  action: "gates.list",
  mutates: false,
  input: z.object({}),
  run: () =>
    db
      .select({ id: gateDevices.id, name: gateDevices.name, revokedAt: gateDevices.revokedAt })
      .from(gateDevices)
      .orderBy(desc(gateDevices.createdAt))
      .limit(100),
});

/** The key is returned here once and never again: only its hash is stored. */
export const createGate = operation({
  action: "gates.create",
  mutates: true,
  input: z.object({ name: z.string().trim().min(1).max(60) }),
  run: async (user, { name }) => {
    const key = newGateKey();
    const id = await db.transaction(async (tx) => {
      const [gate] = await tx
        .insert(gateDevices)
        .values({ name, keyHash: hashGateKey(key) })
        .returning({ id: gateDevices.id });
      await tx.insert(auditLog).values({ actorId: user.id, action: AUDIT_ACTION.GATE_CREATE, targetId: gate.id });
      return gate.id;
    });
    return { id, key };
  },
});

export const revokeGate = operation({
  action: "gates.revoke",
  mutates: true,
  input: z.object({ gateId: z.uuid() }),
  run: (user, { gateId }) =>
    db.transaction(async (tx) => {
      const [revoked] = await tx
        .update(gateDevices)
        .set({ revokedAt: sql`now()` })
        .where(and(eq(gateDevices.id, gateId), isNull(gateDevices.revokedAt)))
        .returning({ id: gateDevices.id });
      if (!revoked) throw new AppError("NOT_FOUND");
      await tx.insert(auditLog).values({ actorId: user.id, action: AUDIT_ACTION.GATE_REVOKE, targetId: gateId });
      return revoked;
    }),
});

export const getGateHealth = operation({
  action: "gate.health",
  mutates: false,
  input: z.object({}),
  run: async () => redisHealth(),
});
