import { redirect } from "next/navigation";

// The admin screens live in the "Admin" tab of the dashboard (sub-tab Sports).
export default function AdminSportsPage() {
  redirect("/dashboard?tab=admin&sub=sports");
}
