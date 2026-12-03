import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { RegisterForm } from "@/components/teams/register-form";
import { requireUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { registerTeam } from "./actions";

export default function RegisterPage({ params }: PageProps<"/t/[slug]/register">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <RegisterContent params={params} />
      </Suspense>
    </main>
  );
}

async function RegisterContent({ params }: { params: PageProps<"/t/[slug]/register">["params"] }) {
  const { t } = await getI18n();
  const { slug } = await params;
  const user = await requireUser(`/t/${slug}/register`);

  const supabase = await createClient();
  const { data: tournament } = await supabase.from("tournaments").select("name, status").eq("slug", slug).maybeSingle();
  if (!tournament) notFound();

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t.teams.registerTitle}</h1>
        <p className="text-sm text-muted-foreground">{tournament.name}</p>
      </header>
      {tournament.status === "open" ? (
        <RegisterForm action={registerTeam.bind(null, slug)} defaultEmail={user.email ?? ""} labels={t.teams} />
      ) : (
        <p className="text-sm text-muted-foreground">{t.teams.closed}</p>
      )}
      <Link href={`/t/${slug}`} className="text-sm underline underline-offset-4">
        ← {tournament.name}
      </Link>
    </>
  );
}
