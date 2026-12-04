import { GroupPage } from "@/components/organizer/sections/group-page";

export default function PoolsPage({ params, searchParams }: PageProps<"/organizer/[id]/pools">) {
  return <GroupPage params={params} searchParams={searchParams} route="pools" />;
}
