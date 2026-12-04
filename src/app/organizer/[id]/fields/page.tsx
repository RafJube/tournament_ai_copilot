import { GroupPage } from "@/components/organizer/sections/group-page";

export default function FieldsPage({ params, searchParams }: PageProps<"/organizer/[id]/fields">) {
  return <GroupPage params={params} searchParams={searchParams} route="fields" />;
}
