import { registerAction } from "@/app/actions";
import { ActionForm } from "@/app/ui/action-form";
import { AuthCard, Field } from "@/app/ui/auth-card";

export default function RegisterPage() {
  return (
    <AuthCard
      title="Create an account"
      intro="You can sign in right after this step."
      link={{ href: "/login", label: "I already have an account" }}
    >
      <ActionForm action={registerAction} submit="Create account" stacked>
        <Field label="Name" name="name" autoComplete="name" maxLength={100} />
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field
          label="Password (12 characters or more)"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
        />
      </ActionForm>
    </AuthCard>
  );
}
