import { redirect } from "next/navigation";
import { requireEmail } from "@/lib/auth";
import { tabName } from "@/lib/columns";
import { defaultPeriod } from "@/lib/ledger";
import { books } from "@/lib/settings";
import SheetView from "./SheetView";

export const dynamic = "force-dynamic";
export default async function Page() {
  const email = await requireEmail(), list = books();
  if (!list.length) redirect("/settings");
  const { year, month } = defaultPeriod();
  // 앱이 내역을 읽고 쓰는 탭. 이름을 바꾸거나 지울 때 경고한다.
  const linked = Object.fromEntries(list.map((b) => [b.year, Array.from({ length: 12 }, (_, i) => tabName(b.tabPattern, b.year, i + 1))]));
  return <SheetView years={list.map((b) => b.year)} initialYear={year} firstTab={linked[year]?.[month - 1] ?? ""} linked={linked} email={email} />;
}
