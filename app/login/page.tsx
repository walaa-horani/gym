import { loginAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { AuthCard, Field } from "@/app/ui/auth-card";

export default function LoginPage() {
  return (
    <AuthCard
      title="Sign in"
      intro="Reserve your next session."
      link={{ href: "/register", label: "Create an account" }}
    >
      <ActionForm action={loginAction} submit="Sign in" stacked>
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
      </ActionForm>
    </AuthCard>
  );
}
