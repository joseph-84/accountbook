/** 화면과 서버가 함께 쓰는 열 정의. 서버 전용 코드를 넣지 않는다. */
export const FIELDS = [
  { key: "date", label: "날짜", required: true, names: ["날짜", "일자", "거래일", "거래일자"] },
  { key: "description", label: "적요", required: true, names: ["적요", "내용", "내역", "항목"] },
  { key: "income", label: "수입", required: false, names: ["수입", "입금", "수입금액"] },
  { key: "expense", label: "지출", required: true, names: ["지출", "출금", "지출금액", "금액"] },
  { key: "category", label: "범주", required: false, names: ["범주", "분류", "카테고리"] },
  { key: "balance", label: "잔고", required: false, names: ["잔고", "잔액"] },
  { key: "merchant", label: "구매처", required: false, names: ["구매처", "사용처", "가맹점"] },
  { key: "note", label: "비고", required: false, names: ["비고", "메모"] },
  { key: "card", label: "카드", required: false, names: ["카드", "결제수단", "카드사"] },
  { key: "auto", label: "자동화", required: false, names: ["자동화", "자동"] },
] as const;
export type FieldKey = (typeof FIELDS)[number]["key"];
/** 항목 → 열 문자. null이면 그 시트에 없는 항목 */
export type Columns = Record<FieldKey, string | null>;
export type Book = {
  year: number; spreadsheetId: string;
  /** {m}=1, {mm}=01, {yy}=27, {yyyy}=2027 */
  tabPattern: string; headerRow: number; firstRow: number; columns: Columns;
};
export type Inspection = {
  title: string; spreadsheetId: string; tabPattern: string; headerRow: number; firstRow: number; columns: Columns;
  /** 기준 탭의 머리글(열 순서)과 앞쪽 몇 행 */
  sampleTab: string; headers: string[]; preview: { row: number; cells: string[] }[]; missing: number[]; different: string[];
};

export const DEFAULT_COLUMNS: Columns = {
  date: "A", description: "B", income: "C", expense: "D", category: "E", balance: "F", merchant: "G", note: "H", card: "I", auto: "J",
};
export function colIndex(letter: string): number {
  let n = 0;
  for (const ch of letter) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}
export function colLetter(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const tabName = (pattern: string, year: number, month: number) =>
  pattern.replace(/\{(yyyy|yy|mm|m)\}/g, (_, k) =>
    k === "yyyy" ? String(year) : k === "yy" ? String(year).slice(2) : k === "mm" ? String(month).padStart(2, "0") : String(month));

/** 머리글 이름으로 열을 찾는다. 같은 이름이 여러 번 나오면 왼쪽 것을 쓴다. */
export function detectColumns(headers: string[]): Columns {
  const used = new Set<number>(), out = {} as Columns;
  for (const f of FIELDS) {
    let at = -1;
    for (const name of f.names) {
      at = headers.findIndex((h, i) => !used.has(i) && h.replace(/\s/g, "") === name);
      if (at >= 0) break;
    }
    if (at >= 0) used.add(at);
    out[f.key] = at >= 0 ? colLetter(at) : null;
  }
  return out;
}
