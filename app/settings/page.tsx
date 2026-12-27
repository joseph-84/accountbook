import { readFile } from "node:fs/promises";
import { requireEmail } from "@/lib/auth";
import { isDemo, todayKST } from "@/lib/config";
import { books } from "@/lib/settings";
import Settings from "./Settings";

export const dynamic = "force-dynamic";

/** 시트를 공유해야 하는 서비스 계정 주소. 키 자체는 화면으로 보내지 않는다. */
async function shareWith(): Promise<string> {
  if (isDemo()) return "demo@example.iam.gserviceaccount.com";
  try { return JSON.parse(await readFile(process.env.GOOGLE_SERVICE_ACCOUNT_FILE ?? "", "utf8")).client_email ?? ""; } catch { return ""; }
}
export default async function Page() {
  const email = await requireEmail();
  return <Settings initial={books()} email={email} shareWith={await shareWith()} thisYear={Number(todayKST().slice(0, 4))} />;
}
