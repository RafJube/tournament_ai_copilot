import { redirect } from "next/navigation";

// The admin screens live in the "Admin" tab of the dashboard (sub-tab Config).
export default function AdminConfigPage() {
  redirect("/dashboard?tab=admin&sub=config");
}
