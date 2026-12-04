import { GroupPage } from "@/components/organizer/sections/group-page";

export default function SettingsPage({ params, searchParams }: PageProps<"/organizer/[id]/settings">) {
  return <GroupPage params={params} searchParams={searchParams} route="settings" />;
}
