import Link from "next/link";
import { Suspense } from "react";
import { ForgotPasswordForm } from "@/components/auth/password-forms";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { requestPasswordReset } from "@/app/auth/actions";

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ForgotCard />
    </Suspense>
  );
}

async function ForgotCard() {
  const { t } = await getI18n();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.auth.forgotTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t.auth.forgotIntro}</p>
        <ForgotPasswordForm action={requestPasswordReset} labels={{ email: t.auth.email, submit: t.auth.sendLink }} />
        <p className="text-sm"><Link href="/login" className="underline">{t.auth.backToLogin}</Link></p>
      </CardContent>
    </Card>
  );
}
