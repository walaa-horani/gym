"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { cancelBooking, createBooking } from "@/db/dal/bookings";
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

export async function bookAction(_: ActionState, form: FormData): Promise<ActionState> {
  return attemptAndRefresh(createBooking, form);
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
