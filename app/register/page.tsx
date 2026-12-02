import Link from "next/link";
import { registerAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";

export default function RegisterPage() {
  return (
    <main>
      <h1>Create an account</h1>
      <ActionForm action={registerAction} submit="Create account">
        <input name="name" placeholder="Name" autoComplete="name" required />
        <input name="email" type="email" placeholder="Email" autoComplete="email" required />
        <input
          name="password"
          type="password"
          placeholder="Password (12 characters or more)"
          autoComplete="new-password"
          minLength={12}
          required
        />
      </ActionForm>
      <Link href="/login">Sign in</Link>
    </main>
  );
}
