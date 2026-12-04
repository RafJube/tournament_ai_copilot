import { GroupPage } from "@/components/organizer/sections/group-page";

export default function FormatPage({ params, searchParams }: PageProps<"/organizer/[id]/format">) {
  return <GroupPage params={params} searchParams={searchParams} route="format" />;
}
