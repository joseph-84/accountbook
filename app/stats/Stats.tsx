"use client";
import { useEffect, useState } from "react";
import type { Series, YearStats } from "@/lib/stats";
import { call, won } from "../client";
import Nav, { YearSelect } from "../Nav";

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const compact = (n: number) => (n >= 1e8 ? `${+(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${won(+(n / 1e4).toFixed(1))}만` : won(n));
/** 축의 끝을 1, 2, 2.5, 5 단위로 맞춘다. */
function ceil(n: number) {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((v) => v >= n)!;
}
type Bars = { name: string; color: string; months: number[] }[];

export default function Stats({ years, initial, email }: { years: number[]; initial: number; email: string }) {
  const [year, setYear] = useState(initial);
  const [month, setMonth] = useState(0);
  const [data, setData] = useState<{ cur: YearStats; prev: YearStats | null } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [category, setCategory] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setBusy(true); setError("");
    const get = (y: number) => call<YearStats>("GET", `/api/stats?year=${y}`);
    // 작년 시트에 문제가 있어도 올해 통계는 보여준다.
    Promise.all([get(year), years.includes(year - 1) ? get(year - 1).catch(() => null) : null])
      .then(([cur, prev]) => { if (live) setData({ cur, prev }); }, (e) => { if (live) { setData(null); setError((e as Error).message); } })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [year, years, attempt]);

  const cur = data?.cur, prev = data?.prev ?? null;
  const pick = (a: number[]) => (month ? a[month - 1] : sum(a));
  const of = (s: YearStats, k: "income" | "expense") => s.months.map((m) => m[k]);
  const label = month ? `${month}월` : "1년 전체";
  const kpi = cur && (() => {
    const income = pick(of(cur, "income")), expense = pick(of(cur, "expense")), active = cur.months.filter((m) => m.count).length;
    return { income, expense, active, avg: active ? sum(of(cur, "expense")) / active : 0, before: prev && pick(of(prev, "expense")) };
  })();
  const chosen = cur?.categories.find((c) => c.name === category);

  return (
    <main className="app plain stats">
      <Nav current="/stats" email={email}><YearSelect years={years} year={year} onChange={(y) => { setYear(y); setCategory(""); }} /></Nav>
      <div className="scope"><label>기간 <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
        <option value={0}>1년 전체</option>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}월</option>)}</select></label></div>
      {error ? <div className="empty" role="alert"><p>{error}</p><button className="secondary" onClick={() => setAttempt((n) => n + 1)}>다시 불러오기</button></div>
      : !cur || !kpi ? <p className="empty" role="status">불러오는 중…</p>
      : (
        <div aria-busy={busy} className={busy ? "dim" : undefined}>
          <dl className="kpis">
            <div><dt>{label} 수입</dt><dd>{won(kpi.income)}</dd></div>
            <div><dt>{label} 지출</dt><dd>{won(kpi.expense)}</dd>
              {kpi.before ? <small>작년보다 {won(Math.abs(kpi.expense - kpi.before))}원 {kpi.expense >= kpi.before ? "많음" : "적음"}</small> : null}</div>
            <div><dt>수입 − 지출</dt><dd>{won(kpi.income - kpi.expense)}</dd></div>
            {!month && <div><dt>월평균 지출</dt><dd>{won(Math.round(kpi.avg))}</dd><small>내역이 있는 {kpi.active}개월 기준</small></div>}
          </dl>

          <Chart title="월별 수입과 지출" month={month} onMonth={setMonth}
            series={[{ name: "수입", color: "var(--s1)", months: of(cur, "income") }, { name: "지출", color: "var(--s2)", months: of(cur, "expense") }]} />
          {prev && <Chart title={`${year - 1}년과 지출 비교`} month={month} onMonth={setMonth}
            series={[{ name: `${year - 1}년`, color: "var(--s0)", months: of(prev, "expense") }, { name: `${year}년`, color: "var(--s2)", months: of(cur, "expense") }]} />}

          <div className="pair">
            <Ranking title={`범주별 지출 (${label})`} rows={cur.categories} pick={pick} selected={category} onSelect={(n) => setCategory(n === category ? "" : n)} hint="범주를 누르면 월별 추이가 나옵니다." />
            <Ranking title={`카드별 지출 (${label})`} rows={cur.cards} pick={pick} />
            <Ranking title={`구매처별 지출 (${label})`} rows={cur.merchants} pick={pick} limit={10} />
            {cur.notes.length > 0 && <Ranking title={`비고별 지출 (${label})`} rows={cur.notes} pick={pick} />}
          </div>
          {chosen && <div key={chosen.name} ref={(el) => { el?.scrollIntoView({ block: "nearest" }); }}><Chart title={`${chosen.name} 월별 지출`} month={month} onMonth={setMonth} series={[{ name: chosen.name, color: "var(--s2)", months: chosen.months }]} /></div>}
          <Pivot stats={cur} />
        </div>
      )}
    </main>
  );
}

function Chart({ title, series, month, onMonth }: { title: string; series: Bars; month: number; onMonth: (m: number) => void }) {
  const [hover, setHover] = useState(0);
  // 환불이 더 많은 달은 음수가 되므로 막대 없이 숫자로만 보여준다.
  const top = ceil(Math.max(0, ...series.flatMap((s) => s.months)));
  const empty = series.every((s) => s.months.every((v) => !v));
  return (
    <section className="chart">
      <div className="block-head"><h2>{title}</h2>
        {series.length > 1 && <ul className="legend">{series.map((s) => <li key={s.name}><i style={{ background: s.color }} />{s.name}</li>)}</ul>}</div>
      {empty ? <p className="empty">아직 내역이 없습니다.</p> : (
        <div className="plot" onPointerLeave={() => setHover(0)}>
          <div className="axis" aria-hidden="true">{[1, 0.5, 0].map((k) => <span key={k} style={{ bottom: `${k * 100}%` }}>{compact(top * k)}</span>)}</div>
          <div className="columns">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <button key={m} type="button" className={month && month !== m ? "col off" : "col"} aria-pressed={month === m}
                aria-label={`${m}월, ${series.map((s) => `${s.name} ${won(s.months[m - 1])}원`).join(", ")}`}
                onPointerEnter={() => setHover(m)} onFocus={() => setHover(m)} onBlur={() => setHover(0)} onClick={() => onMonth(month === m ? 0 : m)}>
                <span className="bars">{series.map((s) => <i key={s.name} style={{ height: `${(Math.max(0, s.months[m - 1]) / top) * 100}%`, background: s.color }} />)}</span>
                <span className="m">{m}</span>
              </button>))}
            {hover > 0 && <div className="tip" style={hover > 6 ? { right: `${((12 - hover + 1) / 12) * 100}%` } : { left: `${(hover / 12) * 100}%` }}>
              <span>{hover}월</span>{series.map((s) => <div key={s.name}><i style={{ background: s.color }} /><b>{won(s.months[hover - 1])}</b> {s.name}</div>)}</div>}
          </div>
        </div>)}
    </section>
  );
}

function Ranking({ title, rows, pick, limit = 20, selected, onSelect, hint }: {
  title: string; rows: Series[]; pick: (a: number[]) => number; limit?: number; selected?: string; onSelect?: (name: string) => void; hint?: string;
}) {
  const all = rows.map((r) => ({ name: r.name, v: pick(r.months) })).filter((r) => r.v !== 0).sort((a, b) => b.v - a.v);
  const list = all.slice(0, limit), rest = sum(all.slice(limit).map((r) => r.v)), max = Math.max(1, ...all.map((r) => r.v)), total = sum(all.map((r) => r.v));
  const share = (v: number) => (total > 0 && v > 0 ? `${((v / total) * 100).toFixed(1)}%` : "");
  const body = (r: { name: string; v: number }) => (<><span className="rk-name">{r.name}</span><span className="rk-val">{won(r.v)}<small>{share(r.v)}</small></span>
    <span className="rk-bar"><i style={{ width: `${(Math.max(0, r.v) / max) * 100}%` }} /></span></>);
  return (
    <section className="chart"><h2>{title}</h2>
      {list.length ? <ul className="ranking">
        {list.map((r) => <li key={r.name}>{onSelect ? <button aria-pressed={selected === r.name} onClick={() => onSelect(r.name)}>{body(r)}</button> : <div>{body(r)}</div>}</li>)}
        {rest !== 0 && <li><div><span className="rk-name">그 외 {all.length - limit}곳</span><span className="rk-val">{won(rest)}<small>{share(rest)}</small></span></div></li>}
      </ul> : <p className="empty">내역이 없습니다.</p>}
      {hint && list.length > 0 && <p className="hint">{hint}</p>}
    </section>
  );
}

function Pivot({ stats }: { stats: YearStats }) {
  const rows: { name: string; months: number[]; strong?: boolean }[] = [
    { name: "수입", months: stats.months.map((m) => m.income), strong: true }, { name: "지출", months: stats.months.map((m) => m.expense), strong: true },
    { name: "차액", months: stats.months.map((m) => m.income - m.expense), strong: true }, ...stats.categories,
  ];
  return (
    <section className="chart"><h2>월별 표</h2>
      <div className="scroll" tabIndex={0} role="group" aria-label="월별 표"><table className="pivot">
        <thead><tr><th scope="col">항목</th>{stats.months.map((m) => <th scope="col" key={m.month}>{m.month}월</th>)}<th scope="col">합계</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className={r.strong ? "strong" : undefined}><th scope="row">{r.name}</th>{r.months.map((v, j) => <td key={j}>{v ? won(v) : "–"}</td>)}<td>{won(sum(r.months))}</td></tr>)}</tbody>
      </table></div>
    </section>
  );
}
