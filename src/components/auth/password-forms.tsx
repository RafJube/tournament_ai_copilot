"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AuthFormState } from "@/app/auth/actions";

type Action = (prev: AuthFormState, formData: FormData) => Promise<AuthFormState>;

function Feedback({ state }: { state: AuthFormState }) {
  return (
    <>
      {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : null}
      {state.message ? <p role="status" className="text-sm text-muted-foreground">{state.message}</p> : null}
    </>
  );
}

export function ForgotPasswordForm({ action, labels }: { action: Action; labels: { email: string; submit: string } }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">{labels.email}</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <Feedback state={state} />
      <Button type="submit" disabled={pending}>{labels.submit}</Button>
    </form>
  );
}

export function ResetPasswordForm({ action, labels }: { action: Action; labels: { password: string; confirm: string; submit: string } }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">{labels.password}</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="confirm">{labels.confirm}</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
      </div>
      <Feedback state={state} />
      <Button type="submit" disabled={pending}>{labels.submit}</Button>
    </form>
  );
}
