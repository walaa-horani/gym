"use client";

import { useActionState, type ReactNode } from "react";
import type { ActionState } from "@/app/actions";

type Props = {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submit: string;
  hidden?: Record<string, string>;
  children?: ReactNode;
};

export function ActionForm({ action, submit, hidden = {}, children }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <button disabled={pending} className="rounded border px-3 py-1 disabled:opacity-50">
        {submit}
      </button>
      {state && <p role="alert">{state.error.message}</p>}
    </form>
  );
}
