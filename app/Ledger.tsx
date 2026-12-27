"use client";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FieldKey } from "@/lib/columns";
import type { Entry, MonthData, Past } from "@/lib/ledger";
import { call, pad, won } from "./client";
import DescriptionInput from "./DescriptionInput";
import Nav, { YearSelect } from "./Nav";

type Data = MonthData & { options: { categories: string[]; cards: string[] }; fields: FieldKey[] };
type Period = { year: number; month: number };
type Form = { type: "expense" | "income"; amount: string; date: string; description: string; category: string; merchant: string; card: string; note: string };

const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export default function Ledger({ initial, years, today, notePresets, email }: { initial: Period; years: number[]; today: string; notePresets: string[]; email: string }) {
  const [period, setPeriod] = useState(initial);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"list" | "sum">("list");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Entry | "new" | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (p: Period) => {
    const n = ++seq.current;
    setError("");
    try {
      const d = await call<Data>("GET", `/api/entries?year=${p.year}&month=${p.month}`);
      if (n === seq.current) setData(d);
    } catch (e) { if (n === seq.current) { setData(null); setError((e as Error).message); } }
  }, []);
  useEffect(() => { void load(period); }, [period, load]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(t);
  }, [notice]);

  const go = (year: number, month: number) => { if (year !== period.year || month !== period.month) { setData(null); setFilter(""); setPeriod({ year, month }); } };

  const groups = useMemo(() => {
    const k = query.trim().toLowerCase(), map = new Map<string, Entry[]>();
    for (const e of data?.entries ?? []) {
      if (filter && e.category !== filter) continue;
      if (k && !`${e.description}\n${e.merchant}\n${e.note}`.toLowerCase().includes(k)) continue;
      const d = e.date ?? "";
      map.set(d, [...(map.get(d) ?? []), e]);
    }
    return [...map].sort(([a], [b]) => (a < b ? 1 : -1));
  }, [data, filter, query]);
  const usedCategories = useMemo(() => [...new Set((data?.entries ?? []).map((e) => e.category).filter(Boolean))], [data]);

  const saved = (date: string | null, message: string) => {
    setEditing(null); setNotice(message);
    const p = date ? { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) } : period;
    if (p.year === period.year && p.month === period.month) void load(p); else { setData(null); setFilter(""); setPeriod(p); }
  };

  return (
    <main className="app">
      <Nav current="/" email={email}><YearSelect years={years} year={period.year} onChange={(y) => go(y, period.month)} /></Nav>

      <nav className="months" aria-label="월 선택">
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
          <button key={m} aria-current={m === period.month ? "true" : undefined} onClick={() => go(period.year, m)}
            ref={(el) => { if (el && m === period.month) el.parentElement!.scrollLeft = el.offsetLeft - el.parentElement!.clientWidth / 2 + el.clientWidth / 2; }}>{m}월</button>
        ))}
      </nav>

      <section className="totals" aria-label={`${period.month}월 합계`}>
        <div className="balance"><span>잔고</span><strong>{data ? won(data.totals.balance) : "–"}<small>원</small></strong></div>
        <dl>
          <div><dt>수입</dt><dd className="in">{data ? won(data.totals.income) : "–"}</dd></div>
          <div><dt>지출</dt><dd>{data ? won(data.totals.expense) : "–"}</dd></div>
        </dl>
      </section>

      <div className="tabs" role="group" aria-label="보기">
        <button aria-pressed={tab === "list"} onClick={() => setTab("list")}>내역</button>
        <button aria-pressed={tab === "sum"} onClick={() => setTab("sum")}>합계</button>
      </div>

      {error ? (
        <div className="empty" role="alert"><p>{error}</p><button className="secondary" onClick={() => void load(period)}>다시 불러오기</button></div>
      ) : !data ? <p className="empty" role="status">불러오는 중…</p>
      : tab === "list" ? (
        <>
          {data.entries.length > 0 && (
            <div className="filters">
              <input type="search" aria-label="내역 검색" placeholder="적요, 구매처, 비고 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
              <select aria-label="범주" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">모든 범주</option>{usedCategories.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          )}
          {groups.map(([date, list]) => (
            <section key={date} className="day">
              <h2>{date ? dayLabel(date) : "날짜 확인 필요"}</h2>
              <ul>{list.map((e) => (
                <li key={e.id}><button className="entry" onClick={() => setEditing(e)}>
                  <span className="what"><b>{e.description || e.merchant || "(적요 없음)"}{e.auto && <i className="tag" title="자동으로 입력된 내역">자동 {e.auto}</i>}</b>
                    <small>{[e.rawDate, e.category, e.merchant, e.card, e.note].filter(Boolean).join(" · ")}</small></span>
                  <span className="amount">
                    {e.income !== 0 && <span className="in">+{won(e.income)}</span>}
                    {(e.expense !== 0 || e.income === 0) && <span>{won(e.expense)}</span>}
                  </span>
                </button></li>
              ))}</ul>
            </section>
          ))}
          {groups.length === 0 && <p className="empty">{data.entries.length ? "조건에 맞는 내역이 없습니다." : `${period.month}월 내역이 없습니다. 첫 내역을 추가해 보세요.`}</p>}
        </>
      ) : (
        <div className="sums">
          <Sums title="범주별" rows={data.byCategory.map((r) => [r.name, r.amount])} />
          <Sums title="카드별" rows={data.byCard.map((r) => [r.name, r.amount])} />
          {data.byNote.map((n) => <Sums key={n.name} title={`비고: ${n.name}`} rows={[["지출", n.expense], ["수입", n.income], ["차액", n.expense - n.income]]} />)}
        </div>
      )}

      <div className="dock"><button className="primary" disabled={!data} onClick={() => setEditing("new")}>내역 추가</button></div>
      <p className="toast" role="status">{notice}</p>
      {editing && data && (
        <Editor key={editing === "new" ? "new" : editing.id} entry={editing === "new" ? null : editing} data={data} today={today}
          notePresets={notePresets} onClose={() => setEditing(null)} onSaved={saved} />
      )}
    </main>
  );
}

function Sums({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <section><h2>{title}</h2>
      {rows.length ? <table><tbody>{rows.map(([n, v]) => <tr key={n}><th scope="row">{n}</th><td>{won(v)}</td></tr>)}</tbody></table> : <p className="empty">내역이 없습니다.</p>}
    </section>
  );
}

function Editor({ entry, data, today, notePresets, onClose, onSaved }: {
  entry: Entry | null; data: Data; today: string; notePresets: string[]; onClose: () => void; onSaved: (date: string | null, message: string) => void;
}) {
  const inMonth = today.startsWith(`${data.year}-${pad(data.month)}`);
  const [f, setF] = useState<Form>(() => entry
    ? { type: entry.income !== 0 && entry.expense === 0 ? "income" : "expense", amount: String(entry.income !== 0 && entry.expense === 0 ? entry.income : entry.expense),
        date: entry.date ?? "", description: entry.description, category: entry.category, merchant: entry.merchant, card: entry.card, note: entry.note }
    : { type: "expense", amount: "", date: inMonth ? today : `${data.year}-${pad(data.month)}-01`, description: "", category: "", merchant: "", card: "", note: "" });
  const [first] = useState(f);
  const [filled, setFilled] = useState(false);
  const has = (k: FieldKey) => data.fields.includes(k);
  const { categories, cards } = data.options;
  // 저장하지 않고 입력칸만 채운다. 이 시트 목록에 없는 범주·카드는 비워 두고 직접 고르게 한다.
  const fill = (p: Past) => {
    const known = (list: string[], v: string) => (!list.length || list.includes(v) ? v : "");
    setF((x) => ({ ...x, type: p.type === "income" && !has("income") ? "expense" : p.type, amount: String(Math.round(Math.abs(p.amount))), description: p.description,
      category: has("category") ? known(categories, p.category) : "", merchant: has("merchant") ? p.merchant : "", card: has("card") ? known(cards, p.card) : "" }));
    setFilled(true); setError("");
  };
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const merchants = useMemo(() => [...new Set(data.entries.map((e) => e.merchant).filter(Boolean))], [data]);
  // 시트에 직접 적은 목록 밖의 값도 그대로 보이게 한다.
  const withCurrent = (list: string[], v: string) => (v && !list.includes(v) ? [v, ...list] : list);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (has("category") && f.type === "expense" && !f.category && (!entry || first.category)) return setError("범주를 선택하세요.");
    void run(async () => {
      if (!entry) {
        const e = await call<Entry>("POST", "/api/entries", { ...f, amount: Number(f.amount) });
        return onSaved(e.date, "추가했습니다.");
      }
      const patch: Record<string, unknown> = {};
      for (const k of Object.keys(f) as (keyof Form)[]) if (f[k] !== first[k]) patch[k] = k === "amount" ? Number(f.amount) : f[k];
      if (!Object.keys(patch).length) return onClose();
      const e = await call<Entry>("PATCH", "/api/entries", { id: entry.id, rev: entry.rev, patch });
      onSaved(patch.date ? e.date : null, "저장했습니다.");
    });
  };

  return (
    <dialog ref={ref} onClose={onClose} onCancel={(e) => { if (busy) e.preventDefault(); }} aria-labelledby="ed-title">
      <form onSubmit={submit}>
        <div className="ed-head"><h2 id="ed-title">{entry ? "내역 수정" : "내역 추가"}</h2>
          <button type="button" className="quiet" onClick={() => ref.current!.close()} disabled={busy}>닫기</button></div>
        <div className="seg" role="group" aria-label="구분">
          <button type="button" aria-pressed={f.type === "expense"} onClick={() => set("type", "expense")}>지출</button>
          <button type="button" disabled={!has("income")} aria-pressed={f.type === "income"} onClick={() => set("type", "income")}>수입</button>
        </div>
        <label className="money">금액
          <span><input inputMode="numeric" autoComplete="off" required autoFocus={!entry} placeholder="0" value={f.amount ? won(Number(f.amount)) : ""}
            onChange={(e) => set("amount", e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 12))} />원</span></label>
        <div className="two">
          <label>날짜<input type="date" required={!entry || !!first.date} min={`${data.year}-01-01`} max={`${data.year}-12-31`} value={f.date} onChange={(e) => set("date", e.target.value)} /></label>
          {has("card") && <label>카드{!cards.length ? <input maxLength={50} value={f.card} onChange={(e) => set("card", e.target.value)} /> : <select value={f.card} onChange={(e) => set("card", e.target.value)}>
            <option value="">카드 아님</option>{withCurrent(cards, f.card).map((c) => <option key={c}>{c}</option>)}</select>}</label>}
        </div>
        <DescriptionInput value={f.description} onChange={(v) => set("description", v)} onPick={fill} />
        {filled && <p className="hint" role="status">지난 내역을 불러왔습니다. 확인하고 고친 뒤 {entry ? "저장" : "추가"}을 눌러야 기록됩니다.</p>}
        {has("category") && (!categories.length ? <label>범주<input maxLength={50} value={f.category} onChange={(e) => set("category", e.target.value)} /></label> : <fieldset><legend>범주{f.type === "income" && " (선택)"}</legend>
          <div className="chips">{withCurrent(categories, f.category).map((c) => (
            <button type="button" key={c} aria-pressed={f.category === c} onClick={() => set("category", f.category === c ? "" : c)}>{c}</button>))}</div></fieldset>)}
        {has("merchant") && <label>구매처<input list="merchants" maxLength={200} value={f.merchant} onChange={(e) => set("merchant", e.target.value)} /></label>}
        <datalist id="merchants">{merchants.map((m) => <option key={m} value={m} />)}</datalist>
        {has("note") && <label>비고<input maxLength={500} value={f.note} onChange={(e) => set("note", e.target.value)} /></label>}
        {has("note") && notePresets.length > 0 && <div className="chips">{notePresets.map((n) => (
          <button type="button" key={n} aria-pressed={f.note === n} onClick={() => set("note", f.note === n ? "" : n)}>{n}</button>))}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="ed-foot">
          {entry && (confirming
            ? <button type="button" className="danger" disabled={busy} onClick={() => void run(async () => { await call("DELETE", "/api/entries", { id: entry.id, rev: entry.rev }); onSaved(null, "삭제했습니다."); })}>정말 삭제</button>
            : <button type="button" className="secondary" disabled={busy} onClick={() => setConfirming(true)}>삭제</button>)}
          <button className="primary" disabled={busy}>{busy ? "처리 중…" : entry ? "저장" : "추가"}</button>
        </div>
      </form>
    </dialog>
  );
}
