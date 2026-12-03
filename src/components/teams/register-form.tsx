"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Messages } from "@/lib/i18n/fr";
import type { RegisterState } from "@/app/t/[slug]/register/actions";

type Props = {
  action: (prev: RegisterState, formData: FormData) => Promise<RegisterState>;
  defaultEmail: string;
  labels: Pick<Messages["teams"], "teamName" | "contactEmail" | "contactHelp" | "submit">;
};

export function RegisterForm({ action, defaultEmail, labels }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="name">{labels.teamName}</Label>
        <Input id="name" name="name" required maxLength={80} autoComplete="off" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="contactEmail">{labels.contactEmail}</Label>
        <Input id="contactEmail" name="contactEmail" type="email" required defaultValue={defaultEmail} />
        <p className="text-xs text-muted-foreground">{labels.contactHelp}</p>
      </div>
      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {labels.submit}
      </Button>
    </form>
  );
}
