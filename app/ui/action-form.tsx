"use client";

import { useActionState, type ReactNode } from "react";
import type { ActionState } from "@/app/actions";

type Props = {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submit: string;
  hidden?: Record<string, string>;
  /** Full-width fields with a primary button, for the sign-in pages. */
  stacked?: boolean;
  children?: ReactNode;
};

export function ActionForm({ action, submit, hidden = {}, stacked = false, children }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={stacked ? "flex flex-col gap-4" : "flex flex-wrap items-center gap-2"}>
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <button disabled={pending} className={`btn ${stacked ? "btn-gold" : "btn-quiet"}`}>
        {submit}
      </button>
      {state && (
        <p role="alert" className="text-sm text-warn">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
