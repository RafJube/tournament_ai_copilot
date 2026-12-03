import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";

export default async function TournamentNotFound() {
  const { t } = await getI18n();
  return (
    <main className="mx-auto flex flex-1 w-full max-w-md flex-col justify-center gap-4 px-4 text-center">
      <p>{t.tournament.notFound}</p>
      <Link href="/" className="underline">
        {t.appName}
      </Link>
    </main>
  );
}
