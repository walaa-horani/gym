"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { cancelBooking } from "@/db/dal/bookings";
import { createGate, revokeGate } from "@/db/dal/gates";
import { freezeMembership, renewMembership, unfreezeMembership } from "@/db/dal/memberships";
import { setUserRole, setUserStatus } from "@/db/dal/users";
import { login, logout, register } from "@/lib/auth/account";
import { toPublicError, type ErrorBody } from "@/lib/errors";

export type ActionState = ErrorBody | null;

// Every function called here authenticates, authorizes, checks the origin and validates by itself.
async function attempt(work: (input: unknown) => Promise<unknown>, form: FormData): Promise<ActionState> {
  try {
    await work(Object.fromEntries(form));
    return null;
  } catch (error) {
    return toPublicError(error).body;
  }
}

export async function loginAction(_: ActionState, form: FormData): Promise<ActionState> {
  const failure = await attempt(login, form);
  if (failure) return failure;
  redirect("/classes");
}

export async function registerAction(_: ActionState, form: FormData): Promise<ActionState> {
  const failure = await attempt(register, form);
  if (failure) return failure;
  redirect("/login");
}

export async function logoutAction(_: ActionState, form: FormData): Promise<ActionState> {
  const failure = await attempt(logout, form);
  if (failure) return failure;
  redirect("/login");
}

async function attemptAndRefresh(work: (input: unknown) => Promise<unknown>, form: FormData) {
  const failure = await attempt(work, form);
  if (!failure) refresh();
  return failure;
}

export async function cancelAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(cancelBooking, form);
}

export async function setRoleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(setUserRole, form);
}

export async function setStatusAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(setUserStatus, form);
}

export async function freezeAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(freezeMembership, form);
}

export async function unfreezeAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(unfreezeMembership, form);
}

export async function renewAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(renewMembership, form);
}

export async function revokeGateAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(revokeGate, form);
}

/** The new key goes back to the admin who asked, once. */
export async function createGateAction(_: unknown, form: FormData): Promise<{ key: string } | ErrorBody> {
  try {
    const { key } = await createGate(Object.fromEntries(form));
    refresh();
    return { key };
  } catch (error) {
    return toPublicError(error).body;
  }
}
