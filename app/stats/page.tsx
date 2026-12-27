import { redirect } from "next/navigation";
import { requireEmail } from "@/lib/auth";
import { defaultPeriod, years } from "@/lib/ledger";
import Stats from "./Stats";

export const dynamic = "force-dynamic";
export default async function Page() {
  const email = await requireEmail(), list = years();
  if (!list.length) redirect("/settings");
  return <Stats years={list} initial={defaultPeriod().year} email={email} />;
}
