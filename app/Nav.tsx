import Link from "next/link";

const PAGES = [["/", "내역"], ["/stats", "통계"], ["/sheet", "시트"], ["/settings", "설정"]] as const;

export default function Nav({ current, email, children }: { current: (typeof PAGES)[number][0]; email: string; children?: React.ReactNode }) {
  return (
    <header>
      <div className="top">
        <h1>공동 가계부</h1>{children}
        <form method="post" action="/api/auth/logout"><button className="quiet" title={email}>로그아웃</button></form>
      </div>
      <nav className="pages" aria-label="화면">
        {PAGES.map(([href, label]) => <Link key={href} href={href} prefetch={false} aria-current={href === current ? "page" : undefined}>{label}</Link>)}
      </nav>
    </header>
  );
}
export function YearSelect({ years, year, onChange }: { years: number[]; year: number; onChange: (y: number) => void }) {
  return years.length > 1 ? (
    <select aria-label="연도" value={year} onChange={(e) => onChange(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}년</option>)}</select>
  ) : <span className="year">{year}년</span>;
}
