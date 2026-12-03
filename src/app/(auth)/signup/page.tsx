import Link from "next/link";
import { AuthForm } from "@/components/auth/auth-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { signup } from "@/app/auth/actions";

export default async function SignupPage() {
  const { t } = await getI18n();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.auth.signupTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <AuthForm mode="signup" action={signup} labels={t.auth} />
        <p className="text-sm text-muted-foreground">
          {t.auth.haveAccount}{" "}
          <Link href="/login" className="underline">
            {t.auth.loginTitle}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
