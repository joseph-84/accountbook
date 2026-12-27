"use client";
import { type FormEvent, useState } from "react";
import { colIndex, colLetter, FIELDS, tabName, type Book, type FieldKey, type Inspection } from "@/lib/columns";
import { call } from "../client";
import Nav from "../Nav";

const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

export default function Settings({ initial, email, shareWith, thisYear }: { initial: Book[]; email: string; shareWith: string; thisYear: number }) {
  const [books, setBooks] = useState(initial);
  const [editing, setEditing] = useState<Book | "new" | null>(initial.length ? null : "new");
  const [notice, setNotice] = useState("");
  const nextYear = books.length ? Math.max(...books.map((b) => b.year)) + 1 : thisYear;
  return (
    <main className="app plain">
      <Nav current="/settings" email={email} />
      <section className="block">
        <div className="block-head"><h2>연동한 시트</h2>{editing === null && <button className="secondary" onClick={() => { setNotice(""); setEditing("new"); }}>시트 연동</button>}</div>
        {books.length === 0 && <p className="hint">아직 연동한 시트가 없습니다.</p>}
        <ul className="books">{books.map((b) => (
          <li key={b.year}>
            <div><b>{b.year}년</b><small>{FIELDS.filter((f) => b.columns[f.key]).map((f) => `${f.label} ${b.columns[f.key]}`).join(" · ")}</small></div>
            <a href={sheetUrl(b.spreadsheetId)} target="_blank" rel="noreferrer">구글시트</a>
            <button className="secondary" onClick={() => { setNotice(""); setEditing(b); }}>열 정의</button>
          </li>))}</ul>
        {notice && <p className="hint" role="status">{notice}</p>}
      </section>
      {editing && <BookEditor key={editing === "new" ? "new" : editing.year} book={editing === "new" ? null : editing} year={nextYear} shareWith={shareWith}
        onClose={() => setEditing(null)} onSaved={(list, message) => { setBooks(list); setEditing(null); setNotice(message); }} />}
    </main>
  );
}

function BookEditor({ book, year: defaultYear, shareWith, onClose, onSaved }: {
  book: Book | null; year: number; shareWith: string; onClose: () => void; onSaved: (books: Book[], message: string) => void;
}) {
  const [year, setYear] = useState(String(book?.year ?? defaultYear));
  const [ref, setRef] = useState(book ? sheetUrl(book.spreadsheetId) : "");
  const [found, setFound] = useState<Inspection | null>(null);
  const [draft, setDraft] = useState<Book | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  /** 처음에는 저장된 정의를 유지하고, '다시 찾기'일 때만 자동으로 찾은 열로 바꾼다. */
  const look = (over: { tabPattern?: string; headerRow?: number } = {}, detect = false) => run(async () => {
    const i = await call<Inspection>("POST", "/api/books/inspect", { ref, year: Number(year), ...(draft ?? book ? { tabPattern: (draft ?? book)!.tabPattern, headerRow: (draft ?? book)!.headerRow } : {}), ...over });
    const keep = !detect && (draft ?? book);
    setFound(i);
    setDraft({ year: Number(year), spreadsheetId: i.spreadsheetId, tabPattern: i.tabPattern, headerRow: i.headerRow, firstRow: keep ? keep.firstRow : i.firstRow, columns: keep ? keep.columns : i.columns });
  });
  const set = (patch: Partial<Book>) => setDraft((d) => d && { ...d, ...patch });
  const setCol = (k: FieldKey, v: string) => draft && set({ columns: { ...draft.columns, [k]: v || null } });
  const save = () => run(async () => {
    const r = await call<{ books: Book[] }>("PUT", "/api/books", { book: { ...draft!, year: Number(year) }, replaces: book?.year });
    onSaved(r.books, `${year}년 시트 설정을 저장했습니다.`);
  });

  const width = found ? Math.max(found.headers.length, ...Object.values(draft!.columns).map((c) => (c ? colIndex(c) + 1 : 0)), 10) : 0;
  const letters = Array.from({ length: width }, (_, i) => colLetter(i));
  const dup = draft && FIELDS.find((f) => draft.columns[f.key] && FIELDS.some((g) => g.key !== f.key && draft.columns[g.key] === draft.columns[f.key]));
  const used = draft ? FIELDS.filter((f) => draft.columns[f.key]) : [];

  return (
    <section className="block book-editor" aria-labelledby="be-title">
      <div className="block-head"><h2 id="be-title">{book ? `${book.year}년 시트 설정` : "시트 연동"}</h2><button className="quiet" disabled={busy} onClick={onClose}>닫기</button></div>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void look({}, !book && !draft); }}>
        {!book && shareWith && <p className="hint">먼저 구글시트에서 아래 계정에 <b>편집자</b> 권한으로 공유하세요.<code>{shareWith}</code></p>}
        <div className="fields">
          <label className="short">연도<input required inputMode="numeric" pattern="20\d\d|2100" title="2000~2100" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
          <label className="grow">구글시트 주소<input required value={ref} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={(e) => { setRef(e.target.value); setFound(null); setDraft(null); }} /></label>
        </div>
        <button className={draft ? "secondary" : "primary"} disabled={busy}>{busy && !draft ? "확인 중…" : draft ? "시트 다시 읽기" : book ? "시트 열어서 열 정의" : "시트 확인"}</button>
      </form>

      {found && draft && (
        <>
          <p className="hint"><b>{found.title}</b> 시트의 ‘{found.sampleTab}’ 탭을 기준으로 보여줍니다.{found.missing.length > 0 && ` 없는 달: ${found.missing.map((m) => `${m}월`).join(", ")}.`}</p>
          {found.different.length > 0 && <p className="error">머리글 위치가 다른 탭이 있습니다: {found.different.join(", ")}. 열 정의는 모든 월 탭에 똑같이 적용되니 시트에서 순서를 맞춰 주세요.</p>}
          <div className="fields">
            <label>탭 이름 형식<input value={draft.tabPattern} onChange={(e) => set({ tabPattern: e.target.value })} /><small>1월은 ‘{tabName(draft.tabPattern, Number(year), 1)}’ 탭. {"{m}"} 1, {"{mm}"} 01, {"{yyyy}"} 연도</small></label>
            <label className="short">머리글 행<input type="number" min={1} max={100} value={draft.headerRow} onChange={(e) => set({ headerRow: Number(e.target.value) })} /></label>
            <label className="short">내역 시작 행<input type="number" min={2} max={200} value={draft.firstRow} onChange={(e) => set({ firstRow: Number(e.target.value) })} /></label>
          </div>
          <button className="secondary" type="button" disabled={busy} onClick={() => void look({ tabPattern: draft.tabPattern, headerRow: draft.headerRow }, true)}>머리글로 열 자동 찾기</button>
          <h3>항목별 열</h3>
          <div className="cols">{FIELDS.map((f) => (
            <label key={f.key}>{f.label}{f.required && " (필수)"}
              <select value={draft.columns[f.key] ?? ""} onChange={(e) => setCol(f.key, e.target.value)}>
                <option value="">{f.required ? "선택하세요" : "사용 안 함"}</option>
                {letters.map((c, i) => <option key={c} value={c}>{c}{found.headers[i] ? ` · ${found.headers[i]}` : ""}</option>)}
              </select></label>))}</div>
          <h3>미리보기</h3>
          <div className="scroll"><table className="preview"><thead><tr><th>행</th>{used.map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead>
            <tbody>{found.preview.filter((r) => r.row >= draft.firstRow).slice(0, 4).map((r) => (
              <tr key={r.row}><td>{r.row}</td>{used.map((f) => <td key={f.key}>{r.cells[colIndex(draft.columns[f.key]!)] ?? ""}</td>)}</tr>))}</tbody></table></div>
          <p className="hint">설정을 바꿔도 시트에 이미 적힌 내용은 옮겨지지 않습니다. 앞으로 읽고 쓰는 위치만 바뀝니다.</p>
          {dup && <p className="error">{draft.columns[dup.key]}열이 두 항목에 지정되어 있습니다.</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {draft && <button className="primary" disabled={busy || !!dup || FIELDS.some((f) => f.required && !draft.columns[f.key])} onClick={() => void save()}>{busy ? "처리 중…" : "저장"}</button>}
        {book && (confirming
          ? <button className="danger" disabled={busy} onClick={() => void run(async () => onSaved((await call<{ books: Book[] }>("DELETE", "/api/books", { year: book.year })).books, `${book.year}년 연동을 해제했습니다. 구글시트는 그대로 있습니다.`))}>{book.year}년 연동 해제</button>
          : <button className="secondary" disabled={busy} onClick={() => setConfirming(true)}>연동 해제</button>)}
      </div>
    </section>
  );
}
