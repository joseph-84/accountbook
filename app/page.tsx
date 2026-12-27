import { sessionEmail } from "@/lib/auth";
import { notePresets, todayKST } from "@/lib/config";
import { defaultPeriod, years } from "@/lib/ledger";
import { redirect } from "next/navigation";
import Ledger from "./Ledger";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const email = await sessionEmail();
  if (email && !years().length) redirect("/settings");
  if (email) return <Ledger initial={defaultPeriod()} years={years()} today={todayKST()} notePresets={notePresets()} email={email} />;
  const { error } = await searchParams;
  return (
    <main className="login">
      <h1>공동 가계부</h1>
      <p>허용된 구글 계정으로 로그인하세요.</p>
      {error && <p className="error" role="alert">{error === "denied" ? "이 계정은 사용할 수 없습니다. 다른 계정으로 로그인하세요." : "로그인하지 못했습니다. 다시 시도하세요."}</p>}
      <a className="primary" href="/api/auth/login">구글로 로그인</a>
    </main>
  );
}
