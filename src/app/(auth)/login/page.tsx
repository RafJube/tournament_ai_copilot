import Link from "next/link";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/auth/redirect";
import { getI18n } from "@/lib/i18n/server";
import { login } from "@/app/auth/actions";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  // searchParams is runtime data: it must be read under <Suspense> (Cache Components)
  return (
    <Suspense fallback={null}>
      <LoginCard searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginCard({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { t } = await getI18n();
  const params = await searchParams;
  const next = typeof params.next === "string" ? safeNextPath(params.next) : undefined;
  const callbackError = params.error === "callback";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.auth.loginTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {callbackError ? (
          <p role="alert" className="text-sm text-destructive">
            {t.auth.callbackError}
          </p>
        ) : null}
        <AuthForm mode="login" action={login} next={next} labels={t.auth} />
        <p className="text-sm"><Link href="/forgot-password" className="underline">{t.auth.forgot}</Link></p>
        <p className="text-sm text-muted-foreground">
          {t.auth.noAccount}{" "}
          <Link href={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"} className="underline">
            {t.auth.signupTitle}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
