import Link from "next/link";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/auth/redirect";
import { getI18n } from "@/lib/i18n/server";
import { signup } from "@/app/auth/actions";

export default function SignupPage({ searchParams }: PageProps<"/signup">) {
  // searchParams is runtime data: it must be read under <Suspense> (Cache Components)
  return (
    <Suspense fallback={null}>
      <SignupCard searchParams={searchParams} />
    </Suspense>
  );
}

async function SignupCard({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const { t } = await getI18n();
  const params = await searchParams;
  const next = typeof params.next === "string" ? safeNextPath(params.next) : undefined;
  const loginHref = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.auth.signupTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <AuthForm mode="signup" action={signup} next={next} labels={t.auth} />
        <p className="text-sm text-muted-foreground">
          {t.auth.haveAccount}{" "}
          <Link href={loginHref} className="underline">
            {t.auth.loginTitle}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
