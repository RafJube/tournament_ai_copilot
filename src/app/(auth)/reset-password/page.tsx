import Link from "next/link";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/auth/password-forms";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { updatePassword } from "@/app/auth/actions";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetCard />
    </Suspense>
  );
}

// Reached from the e-mail link (the callback opened a session). Without a session the link is invalid or expired.
async function ResetCard() {
  const { t } = await getI18n();
  const user = await getCurrentUser();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.auth.resetTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {user ? (
          <ResetPasswordForm action={updatePassword} labels={{ password: t.auth.newPassword, confirm: t.auth.confirmPassword, submit: t.auth.resetSubmit }} />
        ) : (
          <>
            <p role="alert" className="text-sm text-destructive">{t.auth.resetExpired}</p>
            <p className="text-sm"><Link href="/forgot-password" className="underline">{t.auth.forgotTitle}</Link></p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
