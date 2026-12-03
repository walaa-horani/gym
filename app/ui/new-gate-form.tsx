"use client";

import { useActionState } from "react";
import { createGateAction } from "@/app/actions";

/** Creates a gate device and shows its key this one time. */
export function NewGateForm() {
  const [state, formAction, pending] = useActionState(createGateAction, null);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input name="name" aria-label="Gate name" placeholder="Front door" required className="field w-auto" />
        <button disabled={pending} className="btn btn-quiet">
          Add gate
        </button>
      </div>
      {state && "key" in state && (
        <p role="status" className="text-sm break-all">
          Copy this key into the gate now. It will not be shown again: <code className="text-gold">{state.key}</code>
        </p>
      )}
      {state && "error" in state && (
        <p role="alert" className="text-sm text-warn">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
