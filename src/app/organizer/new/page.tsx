import Link from "next/link";
import { Suspense } from "react";
import { CreateTournamentForm } from "@/components/organizer/create-tournament-form";
import { requireUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { createTournament } from "./actions";

export default function NewTournamentPage() {
  // the session cookie is read below: runtime data goes under <Suspense> (Cache Components)
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content />
      </Suspense>
    </main>
  );
}

async function Content() {
  const { t } = await getI18n();
  await requireUser("/organizer/new");
  const supabase = await createClient();
  const { data } = await supabase.from("disciplines").select("id, name").order("name");
  const disciplines = data ?? [];
  const { errors: _errors, title, intro, noDisciplines, ...labels } = t.organizer.create;
  void _errors;

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{intro}</p>
      </header>
      {disciplines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{noDisciplines}</p>
      ) : (
        <CreateTournamentForm action={createTournament} disciplines={disciplines} labels={labels} />
      )}
      <Link href="/dashboard" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        {t.nav.mySpace}
      </Link>
    </>
  );
}
