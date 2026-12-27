"use client";
import { type ClipboardEvent, type KeyboardEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { colLetter } from "@/lib/columns";
import type { Action, ActionResult, Rect, SheetPage } from "@/lib/grid";
import type { CellValue, GridCell } from "@/lib/sheets";
import { call } from "../client";
import Nav, { YearSelect } from "../Nav";

const PAGE = 150;
type Pos = { r: number; c: number };
type Undo = { sheetId: number; at: Pos; before: (CellValue | null)[][]; after: (CellValue | null)[][] };
const rectOf = (a: Pos, b: Pos): Rect => ({ r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r) + 1, c2: Math.max(a.c, b.c) + 1 });

/** 입력줄에 보여줄 글자. 그대로 다시 입력해도 같은 값이 되게 한다. */
function editText(c?: GridCell): string {
  const e = c?.e;
  if (!e) return "";
  if (e.formulaValue !== undefined) return e.formulaValue;
  if (e.boolValue !== undefined) return e.boolValue ? "TRUE" : "FALSE";
  if (e.numberValue !== undefined) {
    const n = e.numberValue;
    if (c?.nf === "DATE" && n >= 1) return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000).toISOString().slice(0, 10);
    if (c?.nf === "PERCENT") return `${+(n * 100).toPrecision(12)}%`;
    if (c?.nf === "TIME" || c?.nf === "DATE_TIME") return c.v ?? String(n);
    return String(n);
  }
  const s = e.stringValue ?? "";
  return /^[=+'-]|^[\d.,\s%₩$:/-]+$|^(true|false)$/i.test(s) ? `'${s}` : s;
}
/** 엑셀·구글시트에서 복사한 표(TSV). 따옴표로 묶인 줄바꿈도 처리한다. */
function parseTsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cur = "", quoted = false;
  const t = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += ch; }
    else if (ch === '"' && cur === "") quoted = true;
    else if (ch === "\t") { rows.at(-1)!.push(cur); cur = ""; }
    else if (ch === "\n") { rows.at(-1)!.push(cur); cur = ""; rows.push([]); }
    else cur += ch;
  }
  rows.at(-1)!.push(cur);
  return rows;
}
const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export default function SheetView({ years, initialYear, firstTab, linked, email }: {
  years: number[]; initialYear: number; firstTab: string; linked: Record<number, string[]>; email: string;
}) {
  const [year, setYear] = useState(initialYear);
  const [page, setPage] = useState<SheetPage | null>(null);
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [head, setHead] = useState<Pos>({ r: 0, c: 0 });
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<Undo[]>([]);
  const [ask, setAsk] = useState<{ title: string; body?: string; input?: string; ok: string; danger?: boolean; run: (v: string) => void } | null>(null);
  const bar = useRef<HTMLInputElement>(null), scroller = useRef<HTMLDivElement>(null), seq = useRef(0), dragging = useRef(false), locked = useRef(false);
  const clip = useRef<{ sheetId: number; rect: Rect; tsv: string } | null>(null);

  const rows = page?.rows ?? [], sheetId = page?.tab.sheetId ?? 0;
  const sel = useMemo(() => rectOf(anchor, head), [anchor, head]);
  const active = rows[anchor.r]?.[anchor.c];
  useEffect(() => { if (!editing) setText(editText(active)); }, [active, editing]);

  const fetchPage = useCallback(async (y: number, id: number | null, count: number) => {
    const n = ++seq.current;
    setBusy(true);
    try {
      const get = (from: number, size: number) => call<SheetPage>("GET", `/api/sheet?year=${y}${id === null ? "" : `&sheetId=${id}`}&from=${from}&rows=${size}`);
      const p = await get(0, Math.min(count, 1000));
      if (n === seq.current) setPage(p);
      return p;
    } catch (e) { if (n === seq.current) setError((e as Error).message); return null; }
    finally { if (n === seq.current) setBusy(false); }
  }, []);
  const reset = () => { setAnchor({ r: 0, c: 0 }); setHead({ r: 0, c: 0 }); setEditing(false); setError(""); scroller.current?.scrollTo(0, 0); };
  const openYear = useCallback(async (y: number, want: string) => {
    setPage(null); setUndo([]); reset();
    const p = await fetchPage(y, null, PAGE), t = p?.tabs.find((x) => x.title.trim() === want);
    if (p && t && t.sheetId !== p.tab.sheetId) await fetchPage(y, t.sheetId, PAGE);
  }, [fetchPage]);
  useEffect(() => { void openYear(initialYear, firstTab); }, [openYear, initialYear, firstTab]);
  const openTab = (id: number) => { reset(); void fetchPage(year, id, PAGE); };
  const more = async () => {
    if (!page || busy) return;
    setBusy(true); setError("");
    const n = ++seq.current;
    try {
      const p = await call<SheetPage>("GET", `/api/sheet?year=${year}&sheetId=${sheetId}&from=${page.to}&rows=${PAGE * 2}`);
      if (n !== seq.current) return;
      // 구글은 내용이 없는 뒤쪽 행을 생략하므로 이어 붙이기 전에 채운다.
      const filled = [...page.rows, ...Array.from({ length: Math.max(0, page.to - page.rows.length) }, () => [])].slice(0, page.to);
      setPage({ ...page, rows: [...filled, ...p.rows], to: p.to, hiddenRows: [...page.hiddenRows, ...p.hiddenRows] });
    } catch (e) { if (n === seq.current) setError((e as Error).message); }
    finally { if (n === seq.current) setBusy(false); }
  };

  const seenIn = (r: Rect) => ({ r: r.r1, c: r.c1, values: Array.from({ length: Math.min(r.r2, page!.to) - r.r1 }, (_, i) => Array.from({ length: r.c2 - r.c1 }, (_, j) => rows[r.r1 + i]?.[r.c1 + j]?.e ?? null)) });
  /** 실행하고 화면을 다시 읽는다. 성공하면 결과를, 실패하면 null을 돌려준다. */
  const act = async (action: Action, seen?: Rect, isUndo = false): Promise<ActionResult | null> => {
    if (!page || locked.current) return null;
    locked.current = true; setBusy(true); setError("");
    let res: ActionResult | null = null;
    try {
      res = await call<ActionResult>("POST", "/api/sheet", { year, sheetId, action, seen: seen && seenIn(seen) });
      if (res.before && res.after && !isUndo) { const u = { sheetId, at: res.at!, before: res.before, after: res.after }; setUndo((l) => [...l.slice(-29), u]); }
      if (["insert", "delete", "addTab", "deleteTab"].includes(action.kind)) setUndo((l) => l.filter((u) => u.sheetId !== sheetId));
    } catch (e) { setError((e as Error).message); setBusy(false); }
    locked.current = false;
    if (res) await fetchPage(year, action.kind === "deleteTab" ? null : res.sheetId ?? sheetId, action.kind === "deleteTab" || res.sheetId !== undefined ? PAGE : page.to);
    return res;
  };

  const move = (p: Pos, extend = false) => {
    if (!page) return;
    const q = { r: Math.max(0, Math.min(p.r, page.to - 1)), c: Math.max(0, Math.min(p.c, page.tab.colCount - 1)) };
    setHead(q); if (!extend) setAnchor(q);
    setEditing(false);
    requestAnimationFrame(() => scroller.current?.querySelector(`[data-c="${q.r},${q.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  };
  const commit = async (value: string, next?: Pos) => {
    const at = anchor;
    if (value === editText(active)) { setEditing(false); if (next) move(next); return; }
    const ok = await act({ kind: "set", at, values: [[value]] }, rectOf(at, at));
    if (ok) { setEditing(false); if (next) move(next); }
  };
  const setAll = (r: Rect, value: string) => act({ kind: "set", at: { r: r.r1, c: r.c1 }, values: Array.from({ length: Math.min(r.r2, page!.to) - r.r1 }, () => Array(r.c2 - r.c1).fill(value)) }, r);
  const undoLast = async () => {
    const u = undo.at(-1);
    if (!u) return;
    if (u.sheetId !== sheetId) return setError("다른 탭에서 한 작업입니다. 그 탭으로 옮긴 뒤 되돌리세요.");
    if (!page || locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      await call("POST", "/api/sheet", { year, sheetId, action: { kind: "restore", at: u.at, values: u.before }, seen: { ...u.at, values: u.after } });
      setUndo((l) => l.slice(0, -1));
    } catch (e) { setError((e as Error).message); }
    locked.current = false;
    await fetchPage(year, sheetId, page.to);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const go = (dr: number, dc: number) => { e.preventDefault(); const from = e.shiftKey && e.key.startsWith("Arrow") ? head : anchor; move({ r: from.r + dr, c: from.c + dc }, e.shiftKey && e.key.startsWith("Arrow")); };
    if (e.key === "Enter") { e.preventDefault(); if (editing) void commit(text, { r: anchor.r + (e.shiftKey ? -1 : 1), c: anchor.c }); else { setEditing(true); bar.current?.setSelectionRange(text.length, text.length); } return; }
    if (e.key === "Tab") { if (editing) { e.preventDefault(); void commit(text, { r: anchor.r, c: anchor.c + (e.shiftKey ? -1 : 1) }); } return; }
    if (e.key === "Escape") { setEditing(false); setText(editText(active)); return; }
    if (editing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === "ArrowDown") go(1, 0); else if (e.key === "ArrowUp") go(-1, 0);
    else if (e.key === "ArrowLeft") go(0, -1); else if (e.key === "ArrowRight") go(0, 1);
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); void setAll(sel, ""); }
    else if (e.key === "F2") { e.preventDefault(); setEditing(true); bar.current?.setSelectionRange(text.length, text.length); }
    else if (ctrl && e.key.toLowerCase() === "z") { e.preventDefault(); void undoLast(); }
    else if (ctrl && e.key.toLowerCase() === "b") { e.preventDefault(); void act({ kind: "format", rect: sel, bold: !active?.bold }); }
  };
  const copy = (e: ClipboardEvent) => {
    if (editing || !page) return;
    e.preventDefault();
    const tsv = Array.from({ length: sel.r2 - sel.r1 }, (_, i) => Array.from({ length: sel.c2 - sel.c1 }, (_, j) => tsvCell(rows[sel.r1 + i]?.[sel.c1 + j]?.v?.trim() ?? "")).join("\t")).join("\n");
    e.clipboardData.setData("text/plain", tsv);
    clip.current = { sheetId, rect: sel, tsv };
  };
  const paste = (e: ClipboardEvent) => {
    if (editing || !page) return;
    e.preventDefault();
    const raw = e.clipboardData.getData("text/plain"), k = clip.current;
    if (!raw && !k) return;
    // 이 화면에서 복사한 것이면 수식 참조와 서식까지 구글시트 방식으로 붙여넣는다.
    if (k && k.sheetId === sheetId && k.tsv === raw.replace(/\r\n?/g, "\n")) {
      const h = k.rect.r2 - k.rect.r1, w = k.rect.c2 - k.rect.c1, sh = sel.r2 - sel.r1, sw = sel.c2 - sel.c1, fits = sh % h === 0 && sw % w === 0;
      const to = { r1: sel.r1, c1: sel.c1, r2: sel.r1 + (fits ? sh : h), c2: sel.c1 + (fits ? sw : w) };
      void act({ kind: "copy", from: k.rect, to }, k.rect);
      return;
    }
    const values = parseTsv(raw), one = values.length === 1 && values[0].length === 1;
    if (one) return void setAll(sel, values[0][0]);
    const to = { r1: sel.r1, c1: sel.c1, r2: sel.r1 + values.length, c2: sel.c1 + Math.max(...values.map((v) => v.length)) };
    void act({ kind: "set", at: { r: sel.r1, c: sel.c1 }, values }, to);
  };

  const down = useCallback((r: number, c: number, shift: boolean, touch: boolean) => {
    setEditing(false); setHead({ r, c });
    if (!shift) setAnchor({ r, c });
    if (!touch) { dragging.current = true; requestAnimationFrame(() => { bar.current?.focus({ preventScroll: true }); bar.current?.select(); }); }
  }, []);
  const over = useCallback((r: number, c: number) => { if (dragging.current) setHead({ r, c }); }, []);
  const openCell = useCallback(() => { setEditing(true); requestAnimationFrame(() => { const b = bar.current; b?.focus({ preventScroll: true }); b?.setSelectionRange(b.value.length, b.value.length); }); }, []);
  useEffect(() => { const up = () => { dragging.current = false; }; addEventListener("pointerup", up); addEventListener("pointercancel", up); return () => { removeEventListener("pointerup", up); removeEventListener("pointercancel", up); }; }, []);
  useEffect(() => { if (!editing && document.activeElement === bar.current) bar.current?.select(); }, [text, editing]);

  const spans = useMemo(() => {
    const at = new Map<string, { rs: number; cs: number }>(), covered = new Set<string>();
    for (const m of page?.merges ?? []) {
      if (m.r1 >= page!.to) continue;
      const r2 = Math.min(m.r2, page!.to);
      at.set(`${m.r1},${m.c1}`, { rs: r2 - m.r1, cs: m.c2 - m.c1 });
      for (let r = m.r1; r < r2; r++) for (let c = m.c1; c < m.c2; c++) if (r !== m.r1 || c !== m.c1) covered.add(`${r},${c}`);
    }
    return { at, covered };
  }, [page]);

  const nRows = sel.r2 - sel.r1, nCols = sel.c2 - sel.c1;
  const name = `${colLetter(sel.c1)}${sel.r1 + 1}${nRows * nCols > 1 ? `:${colLetter(sel.c2 - 1)}${sel.r2}` : ""}`;
  const numbers = useMemo(() => {
    const out: number[] = [];
    if (nRows * nCols > 1) for (let r = sel.r1; r < Math.min(sel.r2, rows.length); r++) for (let c = sel.c1; c < sel.c2; c++) {
      const x = rows[r]?.[c]; if (x?.num) { const n = x.e?.numberValue ?? Number(x.v?.replace(/[^\d.-]/g, "").replace(/^-$/, "0")); if (Number.isFinite(n)) out.push(n); }
    }
    return out;
  }, [rows, sel, nRows, nCols]);
  const structure = (dim: "ROWS" | "COLUMNS") => dim === "ROWS" ? { at: sel.r1, count: nRows, label: `${sel.r1 + 1}${nRows > 1 ? `~${sel.r2}` : ""}행` } : { at: sel.c1, count: nCols, label: `${colLetter(sel.c1)}${nCols > 1 ? `~${colLetter(sel.c2 - 1)}` : ""}열` };
  const remove = (dim: "ROWS" | "COLUMNS") => {
    const s = structure(dim), full = dim === "ROWS" ? { ...sel, c1: 0, c2: page!.tab.colCount } : { ...sel, r1: 0, r2: page!.to };
    setAsk({ title: `${s.label}을 삭제할까요?`, danger: true, ok: "삭제", body: dim === "ROWS" ? "같은 행에 있는 오른쪽 표(총계, 정기지출)도 함께 삭제됩니다. 여기서는 되돌릴 수 없고 구글시트의 버전 기록에서만 복구할 수 있습니다." : "열이 당겨지므로 설정의 열 정의도 다시 맞춰야 합니다. 여기서는 되돌릴 수 없고 구글시트의 버전 기록에서만 복구할 수 있습니다.",
      run: () => void act({ kind: "delete", dim, at: s.at, count: s.count }, full) });
  };
  const isLinked = !!page && (linked[year] ?? []).includes(page.tab.title.trim());
  const F = (label: string, action: Omit<Extract<Action, { kind: "format" }>, "kind" | "rect">, cls?: string, pressed?: boolean) =>
    <button type="button" disabled={busy} aria-pressed={pressed} className={cls} onClick={() => void act({ kind: "format", rect: sel, ...action })}>{label}</button>;

  return (
    <main className="sheet">
      <div className="sheet-top"><Nav current="/sheet" email={email}><YearSelect years={years} year={year} onChange={(y) => { setYear(y); void openYear(y, linked[y]?.[0] ?? ""); }} /></Nav></div>
      {page && (<>
        <div className="sheet-tabs">
          <select aria-label="탭" value={sheetId} disabled={busy} onChange={(e) => openTab(Number(e.target.value))}>{page.tabs.map((t) => <option key={t.sheetId} value={t.sheetId}>{t.title}{t.hidden ? " (숨김)" : ""}</option>)}</select>
          <details className="menu" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) e.currentTarget.open = false; }}><summary>탭 관리</summary><div>
            <button onClick={() => setAsk({ title: "새 탭 이름", input: "", ok: "추가", run: (v) => void act({ kind: "addTab", title: v }).then((r) => r && reset()) })}>새 탭</button>
            <button onClick={() => setAsk({ title: `'${page.tab.title}' 탭을 복제할 이름`, input: `${page.tab.title} 사본`, ok: "복제", run: (v) => void act({ kind: "duplicateTab", title: v }).then((r) => r && reset()) })}>탭 복제</button>
            <button onClick={() => setAsk({ title: "탭 이름 바꾸기", body: isLinked ? "가계부 내역이 연결된 탭입니다. 이름을 바꾸면 앱에서 이 달을 찾지 못합니다." : undefined, input: page.tab.title, ok: "바꾸기", run: (v) => void act({ kind: "renameTab", title: v }) })}>이름 바꾸기</button>
            <button className="danger-text" onClick={() => setAsk({ title: `'${page.tab.title}' 탭을 삭제할까요?`, danger: true, ok: "삭제", body: `${isLinked ? "이 달의 가계부 내역이 모두 삭제됩니다. " : ""}여기서는 되돌릴 수 없고 구글시트의 버전 기록에서만 복구할 수 있습니다.`, run: () => void act({ kind: "deleteTab" }).then((r) => r && reset()) })}>탭 삭제</button>
          </div></details>
          <button className="secondary" disabled={busy} onClick={() => { setError(""); void fetchPage(year, sheetId, page.to); }}>새로고침</button>
          <a href={page.url} target="_blank" rel="noreferrer">구글시트에서 열기</a>
        </div>
        <div className="tools" role="toolbar" aria-label="편집 도구">
          <button type="button" disabled={busy || !undo.length} onClick={() => void undoLast()}>되돌리기</button>
          {F("굵게", { bold: !active?.bold }, "b", !!active?.bold)}{F("기울임", { italic: !active?.italic }, "i", !!active?.italic)}{F("취소선", { strike: !active?.strike }, "s", !!active?.strike)}
          <label>글자색<input type="color" disabled={busy} key={`f${name}${active?.fg}`} defaultValue={active?.fg ?? "#000000"} onBlur={(e) => { if (e.target.value !== (active?.fg ?? "#000000")) void act({ kind: "format", rect: sel, fg: e.target.value }); }} /></label>
          <label>배경색<input type="color" disabled={busy} key={`b${name}${active?.bg}`} defaultValue={active?.bg ?? "#ffffff"} onBlur={(e) => { if (e.target.value !== (active?.bg ?? "#ffffff")) void act({ kind: "format", rect: sel, bg: e.target.value === "#ffffff" ? null : e.target.value }); }} /></label>
          <select aria-label="정렬" value="" disabled={busy} onChange={(e) => void act({ kind: "format", rect: sel, align: e.target.value as "LEFT" })}><option value="" disabled>맞춤</option><option value="LEFT">왼쪽</option><option value="CENTER">가운데</option><option value="RIGHT">오른쪽</option></select>
          <select aria-label="표시 형식" value="" disabled={busy} onChange={(e) => void act({ kind: "format", rect: sel, number: e.target.value as "won" })}><option value="" disabled>표시 형식</option><option value="won">1,000</option><option value="plain">숫자</option><option value="percent">퍼센트</option><option value="date">날짜</option><option value="text">글자</option></select>
          <details className="menu" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) e.currentTarget.open = false; }}><summary>행·열·범위</summary><div>
            <button disabled={busy} onClick={() => void act({ kind: "insert", dim: "ROWS", at: sel.r1, count: nRows })}>위에 {nRows}행 삽입</button>
            <button disabled={busy} onClick={() => void act({ kind: "insert", dim: "ROWS", at: sel.r2, count: nRows })}>아래에 {nRows}행 삽입</button>
            <button disabled={busy} onClick={() => void act({ kind: "insert", dim: "COLUMNS", at: sel.c1, count: nCols })}>왼쪽에 {nCols}열 삽입</button>
            <button disabled={busy} onClick={() => void act({ kind: "insert", dim: "COLUMNS", at: sel.c2, count: nCols })}>오른쪽에 {nCols}열 삽입</button>
            <button disabled={busy || nRows < 2} onClick={() => void act({ kind: "sort", rect: sel, col: anchor.c, desc: false }, sel)}>{colLetter(anchor.c)}열 기준 오름차순</button>
            <button disabled={busy || nRows < 2} onClick={() => void act({ kind: "sort", rect: sel, col: anchor.c, desc: true }, sel)}>{colLetter(anchor.c)}열 기준 내림차순</button>
            <button disabled={busy || nRows * nCols < 2} onClick={() => setAsk({ title: `${name}을 병합할까요?`, body: "왼쪽 위 칸의 값만 남고 나머지 값은 지워집니다.", ok: "병합", run: () => void act({ kind: "merge", rect: sel }) })}>셀 병합</button>
            <button disabled={busy} onClick={() => void act({ kind: "unmerge", rect: sel })}>병합 해제</button>
            <button disabled={busy} onClick={() => void setAll(sel, "")}>내용 지우기</button>
            <button disabled={busy} className="danger-text" onClick={() => remove("ROWS")}>{structure("ROWS").label} 삭제</button>
            <button disabled={busy} className="danger-text" onClick={() => remove("COLUMNS")}>{structure("COLUMNS").label} 삭제</button>
          </div></details>
        </div>
        <form className="formula" onSubmit={(e) => { e.preventDefault(); void commit(text); }}>
          <output>{name}</output>
          <input ref={bar} aria-label={`${name} 값 또는 수식`} autoComplete="off" autoCapitalize="off" spellCheck={false} value={text} readOnly={busy}
            onChange={(e) => { setEditing(true); setText(e.target.value); }} onPointerDown={() => { if (document.activeElement === bar.current) setEditing(true); }} onKeyDown={onKeyDown} onCopy={copy} onPaste={paste}
            onCut={(e) => { if (!editing) { copy(e); void setAll(sel, ""); } }} />
          {active?.list && !editing && <select aria-label="목록에서 선택" disabled={busy} value={active.list.includes(active.v?.trim() ?? "") ? active.v!.trim() : ""} onChange={(e) => void commit(e.target.value)}><option value="">목록</option>{active.list.map((v) => <option key={v}>{v}</option>)}</select>}
          {editing && <><button className="primary" disabled={busy}>입력</button><button type="button" className="quiet" onClick={() => { setEditing(false); setText(editText(active)); }}>취소</button></>}
        </form>
      </>)}
      <p className="status" role={error ? "alert" : "status"}>{error ? <span className="error">{error}</span> : busy ? "처리 중…" : numbers.length ? `합계 ${numbers.reduce((a, b) => a + b, 0).toLocaleString("ko-KR")} · 평균 ${(numbers.reduce((a, b) => a + b, 0) / numbers.length).toLocaleString("ko-KR", { maximumFractionDigits: 1 })} · 숫자 ${numbers.length}개` : ""}</p>
      {!page && !busy && <div className="empty"><button className="secondary" onClick={() => void openYear(year, firstTab)}>다시 불러오기</button></div>}
      {page && (
        <div className="grid" ref={scroller}>
          <table style={{ width: 44 + Array.from({ length: page.tab.colCount }, (_, c) => (page.hiddenCols.includes(c) ? 0 : page.widths[c] ?? 100)).reduce((a, b) => a + b, 0) }}>
            <colgroup><col style={{ width: 44 }} />{Array.from({ length: page.tab.colCount }, (_, c) => page.hiddenCols.includes(c) ? null : <col key={c} style={{ width: page.widths[c] ?? 100 }} />)}</colgroup>
            <thead><tr><th aria-label="행" />{Array.from({ length: page.tab.colCount }, (_, c) => page.hiddenCols.includes(c) ? null :
              <th key={c} scope="col" className={c >= sel.c1 && c < sel.c2 ? "on" : undefined} onClick={() => { setAnchor({ r: 0, c }); setHead({ r: page.to - 1, c }); setEditing(false); }}>{colLetter(c)}</th>)}</tr></thead>
            <tbody>{Array.from({ length: page.to }, (_, r) => page.hiddenRows.includes(r) ? null : (
              <RowView key={r} r={r} cells={rows[r]} cols={page.tab.colCount} hidden={page.hiddenCols} spans={spans}
                c1={r >= sel.r1 && r < sel.r2 ? sel.c1 : -1} c2={r >= sel.r1 && r < sel.r2 ? sel.c2 : -1} active={anchor.r === r ? anchor.c : -1}
                draft={editing && anchor.r === r ? text : undefined} onDown={down} onOver={over} onOpen={openCell} />))}</tbody>
          </table>
          {page.to < page.tab.rowCount && <button className="secondary more" disabled={busy} onClick={() => void more()}>{page.to + 1}행부터 더 보기 (전체 {page.tab.rowCount}행)</button>}
        </div>
      )}
      {ask && <Ask key={ask.title} {...ask} onClose={() => setAsk(null)} />}
    </main>
  );
}

const RowView = memo(function RowView({ r, cells, cols, hidden, spans, c1, c2, active, draft, onDown, onOver, onOpen }: {
  r: number; cells?: GridCell[]; cols: number; hidden: number[]; spans: { at: Map<string, { rs: number; cs: number }>; covered: Set<string> };
  c1: number; c2: number; active: number; draft?: string; onDown: (r: number, c: number, shift: boolean, touch: boolean) => void; onOver: (r: number, c: number) => void; onOpen: () => void;
}) {
  return (
    <tr><th scope="row" className={c1 >= 0 ? "on" : undefined} onClick={() => { onDown(r, 0, false, true); onDown(r, cols - 1, true, true); }}>{r + 1}</th>
      {Array.from({ length: cols }, (_, c) => {
        const k = `${r},${c}`;
        if (hidden.includes(c) || spans.covered.has(k)) return null;
        const x = cells?.[c], s = spans.at.get(k);
        return <td key={c} data-c={k} rowSpan={s?.rs} colSpan={s?.cs} className={`${c >= c1 && c < c2 ? "sel" : ""}${c === active ? " cur" : ""}` || undefined}
          style={{ textAlign: x?.align ? (x.align.toLowerCase() as "left") : x?.num ? "right" : undefined, color: x?.fg, backgroundColor: x?.bg, fontWeight: x?.bold ? 700 : undefined, fontStyle: x?.italic ? "italic" : undefined, textDecoration: x?.strike ? "line-through" : undefined }}
          onPointerDown={(e) => { if (e.button === 0 && e.pointerType === "mouse") { e.preventDefault(); onDown(r, c, e.shiftKey, false); } }} onPointerEnter={() => onOver(r, c)}
          onClick={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== "mouse") onDown(r, c, e.shiftKey, true); }} onDoubleClick={onOpen}>{c === active && draft !== undefined ? draft : x?.v}</td>;
      })}</tr>
  );
});

function Ask({ title, body, input, ok, danger, run, onClose }: { title: string; body?: string; input?: string; ok: string; danger?: boolean; run: (v: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [v, setV] = useState(input ?? "");
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="ask-title">
      <form onSubmit={(e) => { e.preventDefault(); ref.current!.close(); run(v.trim()); }}>
        <h2 id="ask-title">{title}</h2>{body && <p className="hint">{body}</p>}
        {input !== undefined && <input aria-labelledby="ask-title" required maxLength={100} value={v} onChange={(e) => setV(e.target.value)} />}
        <div className="ed-foot"><button type="button" className="secondary" autoFocus={danger} onClick={() => ref.current!.close()}>취소</button><button className={danger ? "danger" : "primary"}>{ok}</button></div>
      </form>
    </dialog>
  );
}
