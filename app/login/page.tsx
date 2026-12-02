import Link from "next/link";
import { loginAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <ActionForm action={loginAction} submit="Sign in">
        <input name="email" type="email" placeholder="Email" autoComplete="email" required />
        <input name="password" type="password" placeholder="Password" autoComplete="current-password" required />
      </ActionForm>
      <Link href="/register">Create an account</Link>
    </main>
  );
}
