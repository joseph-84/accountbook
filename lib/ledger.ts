import { createHash } from "node:crypto";
import { z } from "zod";
import { colIndex, FIELDS, tabName, type Book } from "./columns";
import { notePresets, todayKST } from "./config";
import { AppError } from "./errors";
import { books, getBook, lastColumn } from "./settings";
import { sheets, type Cell, type CellValue, type SheetRequest, type Tab } from "./sheets";

const EDITABLE = ["date", "description", "income", "expense", "category", "merchant", "note", "card"] as const;
type Field = (typeof EDITABLE)[number];
/** MCP로 넣은 내역의 자동화 칸에 적는 표시 */
export const AUTO_MARK = "O";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}, "없는 날짜입니다.");
const text = (max: number) => z.string().trim().max(max);

export const entryShape = {
  date: isoDate.describe("날짜, YYYY-MM-DD"),
  type: z.enum(["expense", "income"]).describe("expense=지출, income=수입"),
  amount: z.number().int().positive().max(1e12).describe("금액(원), 양의 정수"),
  description: text(200).min(1).describe("적요: 무엇에 쓴 돈인지"),
  category: text(50).describe("범주. 지출이면 필수이며 시트 목록에 있는 값만 가능"),
  merchant: text(200).describe("구매처"),
  note: text(500).describe("비고"),
  card: text(50).describe("카드. 카드 결제일 때만, 시트 목록에 있는 값만 가능"),
};
export const newEntrySchema = z.object({
  ...entryShape,
  category: entryShape.category.default(""), merchant: entryShape.merchant.default(""),
  note: entryShape.note.default(""), card: entryShape.card.default(""),
});
export const patchSchema = z.object(entryShape).partial();
export const idSchema = z.string().regex(/^\d{4}-\d{1,2}-\d+$/);
export type NewEntry = z.infer<typeof newEntrySchema>;
export type EntryPatch = z.infer<typeof patchSchema>;

export type Entry = {
  id: string; rev: string; date: string | null; rawDate: string; description: string;
  income: number; expense: number; category: string; merchant: string; note: string; card: string;
  /** 자동화 칸의 값. MCP로 넣은 내역은 "O" */
  auto: string;
};
export type MonthData = {
  year: number; month: number; entries: Entry[];
  totals: { income: number; expense: number; balance: number };
  byCategory: { name: string; amount: number }[];
  byCard: { name: string; amount: number }[];
  byNote: { name: string; expense: number; income: number }[];
};

const EPOCH = Date.UTC(1899, 11, 30);
export const toSerial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - EPOCH) / 86_400_000);
export const fromSerial = (n: number) => new Date(EPOCH + Math.floor(n) * 86_400_000).toISOString().slice(0, 10);

const blank = (v: Cell) => v === undefined || v === null || v === "";
const str = (v: Cell) => (blank(v) ? "" : String(v).trim());
const num = (v: Cell) => (typeof v === "number" ? v : Number(str(v).replace(/[,\s원]/g, "")) || 0);

/** 열 정의에 맞춰 한 행을 항목별 값으로 바꾼다. 시트에 없는 항목은 빈 값이 된다. */
type Row = Record<Field | "auto" | "balance", Cell>;
const toRow = (book: Book, r: Cell[] = []) =>
  Object.fromEntries(FIELDS.map(({ key }) => [key, book.columns[key] ? r[colIndex(book.columns[key]!)] : undefined])) as Row;
const hasEntry = (r: Row) => EDITABLE.some((f) => !blank(r[f]));
const occupied = (r: Row) => hasEntry(r) || !blank(r.auto);
const revOf = (r: Row) =>
  createHash("sha256").update(JSON.stringify(EDITABLE.map((f) => r[f] ?? ""))).digest("hex").slice(0, 16);

function parse(year: number, month: number, row: number, r: Row): Entry {
  const d = r.date;
  return {
    id: `${year}-${month}-${row}`, rev: revOf(r),
    date: typeof d === "number" ? fromSerial(d) : null, rawDate: typeof d === "number" ? "" : str(d),
    description: str(r.description), income: num(r.income), expense: num(r.expense),
    category: str(r.category), merchant: str(r.merchant), note: str(r.note), card: str(r.card), auto: str(r.auto),
  };
}

async function tabOf(book: Book, month: number): Promise<Tab> {
  const name = tabName(book.tabPattern, book.year, month);
  const tab = (await sheets().info(book.spreadsheetId)).tabs.find((t) => t.title.trim() === name);
  if (!tab) throw new AppError(`시트에서 '${name}' 탭을 찾을 수 없습니다.`, 404);
  return tab;
}
export const quote = (title: string) => `'${title.replace(/'/g, "''")}'`;
const q = (tab: Tab) => quote(tab.title);

const optionCache = new Map<string, { at: number; value: { categories: string[]; cards: string[] } }>();
export async function options(year: number, month: number) {
  const book = getBook(year), key = JSON.stringify([book, month]), hit = optionCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value;
  const tab = await tabOf(book, month);
  const list = (col: string | null) => (col ? sheets().dropdown(book.spreadsheetId, `${q(tab)}!${col}${book.firstRow}`) : []);
  const [categories, cards] = await Promise.all([list(book.columns.category), list(book.columns.card)]);
  const value = { categories, cards };
  optionCache.set(key, { at: Date.now(), value });
  return value;
}
/** 이 연도의 시트에 있는 항목 */
export const fieldsOf = (year: number) => {
  const { columns } = getBook(year);
  return FIELDS.filter((f) => columns[f.key]).map((f) => f.key);
};

/** 오늘이 등록된 연도에 없으면(예: 새해 가계부를 미리 준비한 경우) 가장 가까운 달을 고른다. */
export function defaultPeriod() {
  const [y, m] = todayKST().split("-").map(Number), list = years();
  if (!list.length || list.includes(y)) return { year: y, month: m };
  return list[0] > y ? { year: list[0], month: 1 } : { year: list[list.length - 1], month: 12 };
}
export const years = () => books().map((b) => b.year);

const parseRows = (book: Book, month: number, rows: Cell[][]) =>
  rows.flatMap((raw, i) => { const r = toRow(book, raw); return hasEntry(r) ? [parse(book.year, month, i + book.firstRow, r)] : []; });
const dataRange = (book: Book, tab: Tab) => `${q(tab)}!A${book.firstRow}:${lastColumn(book.columns)}`;

/** 한 해의 모든 월 탭을 한 번에 읽는다. 아직 없는 월 탭은 건너뛴다. */
export async function getYear(year: number): Promise<{ month: number; entries: Entry[] }[]> {
  const book = getBook(year), { tabs } = await sheets().info(book.spreadsheetId);
  const found = Array.from({ length: 12 }, (_, i) => i + 1).flatMap((month) => {
    const tab = tabs.find((t) => t.title.trim() === tabName(book.tabPattern, year, month));
    return tab ? [{ month, tab }] : [];
  });
  const values = await sheets().readMany(book.spreadsheetId, found.map((f) => dataRange(book, f.tab)), "UNFORMATTED_VALUE");
  return found.map(({ month }, i) => ({ month, entries: parseRows(book, month, values[i]) }));
}

export async function getMonth(year: number, month: number): Promise<MonthData> {
  const book = getBook(year), tab = await tabOf(book, month);
  const entries = parseRows(book, month, await sheets().read(book.spreadsheetId, dataRange(book, tab), "UNFORMATTED_VALUE"));
  const cat = new Map<string, number>(), card = new Map<string, number>();
  for (const e of entries) {
    // 시트의 '총계' 표와 같은 기준: 지출 - 수입(환불 등)
    if (e.category) cat.set(e.category, (cat.get(e.category) ?? 0) + e.expense - e.income);
    else if (e.expense) cat.set("미분류", (cat.get("미분류") ?? 0) + e.expense);
    if (e.card) card.set(e.card, (card.get(e.card) ?? 0) + e.expense);
  }
  const income = entries.reduce((t, e) => t + e.income, 0), expense = entries.reduce((t, e) => t + e.expense, 0);
  const sorted = (m: Map<string, number>) =>
    [...m].map(([name, amount]) => ({ name, amount })).filter((x) => x.amount !== 0).sort((a, b) => b.amount - a.amount);
  return {
    year, month, entries,
    totals: { income, expense, balance: income - expense },
    byCategory: sorted(cat), byCard: sorted(card),
    byNote: notePresets().map((name) => {
      const own = entries.filter((e) => e.note === name);
      return { name, expense: own.reduce((s, e) => s + e.expense, 0), income: own.reduce((s, e) => s + e.income, 0) };
    }),
  };
}

// 읽고 나서 쓰는 사이에 다른 요청이 끼어들지 않도록 쓰기는 한 번에 하나씩 처리한다.
let queue: Promise<unknown> = Promise.resolve();
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

const toCell = (v: string | number | null): CellValue | undefined => {
  if (v === null || v === "") return undefined;
  return typeof v === "number" ? { numberValue: v } : { stringValue: v };
};
const put = (sheetId: number, row: number, col: number, values: (CellValue | undefined)[]): SheetRequest => ({
  updateCells: {
    fields: "userEnteredValue", start: { sheetId, rowIndex: row - 1, columnIndex: col },
    rows: [{ values: values.map((v) => (v ? { userEnteredValue: v } : {})) }],
  },
});

type RowValues = Record<Field | "auto", string | number | null>;

/** 마지막 내역 다음 행에 쓴다. 잔고는 비어 있는 칸만 기존과 같은 수식으로 채운다. */
async function appendRequests(book: Book, tab: Tab, list: RowValues[]): Promise<{ row: number; requests: SheetRequest[] }> {
  const { firstRow, columns } = book;
  const rows = (await sheets().read(book.spreadsheetId, dataRange(book, tab), "FORMULA")).map((r) => toRow(book, r));
  let last = firstRow - 1;
  rows.forEach((r, i) => { if (occupied(r)) last = i + firstRow; });
  const row = last + 1, end = last + list.length, requests: SheetRequest[] = [];
  if (end > tab.rowCount) requests.push({ appendDimension: { sheetId: tab.sheetId, dimension: "ROWS", length: end - tab.rowCount + 99 } });
  list.forEach((v, i) => {
    for (const f of [...EDITABLE, "auto"] as const) {
      const cell = toCell(v[f]);
      if (cell && columns[f]) requests.push(put(tab.sheetId, row + i, colIndex(columns[f]), [cell]));
    }
  });
  const { balance: B, income: I, expense: E } = columns;
  if (B)
    for (let r = firstRow + 1; r <= end; r++)
      if (blank(rows[r - firstRow]?.balance))
        requests.push(put(tab.sheetId, r, colIndex(B), [{ formulaValue: `=${B}${r - 1}${I ? `+${I}${r}` : ""}-${E}${r}` }]));
  return { row, requests };
}

/** 이 시트에 열이 없는 항목은 조용히 버리지 않고 알려준다. */
function checkFields(book: Book, v: Partial<RowValues>) {
  for (const f of EDITABLE)
    if (!blank(v[f]) && !book.columns[f])
      throw new AppError(`${book.year}년 시트에는 '${FIELDS.find((x) => x.key === f)!.label}' 열이 없습니다. 설정에서 열을 지정하세요.`);
}

async function checkOptions(year: number, month: number, e: { type?: string; category?: string; card?: string }) {
  const o = await options(year, month);
  if (e.category && o.categories.length && !o.categories.includes(e.category))
    throw new AppError(`'${e.category}'은(는) 없는 범주입니다. 가능한 값: ${o.categories.join(", ")}`);
  if (e.card && o.cards.length && !o.cards.includes(e.card))
    throw new AppError(`'${e.card}'은(는) 없는 카드입니다. 가능한 값: ${o.cards.join(", ")}`);
  if (e.type === "expense" && !e.category && getBook(year).columns.category) throw new AppError(`지출은 범주가 필요합니다. 가능한 값: ${o.categories.join(", ") || "직접 입력"}`);
}
const split = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) });

const rowRange = (book: Book, tab: Tab, row: number) => `${q(tab)}!A${row}:${lastColumn(book.columns)}${row}`;
async function readEntry(book: Book, month: number, row: number): Promise<Entry> {
  const tab = await tabOf(book, month);
  const [r] = await sheets().read(book.spreadsheetId, rowRange(book, tab, row), "UNFORMATTED_VALUE");
  return parse(book.year, month, row, toRow(book, r));
}

/** auto: MCP처럼 사람이 화면에서 직접 넣지 않은 경우. 자동화 열에 표시한다. */
export const addEntry = async (input: NewEntry, opts: { auto?: boolean } = {}): Promise<Entry> => (await addEntries([input], opts))[0];

/**
 * 여러 건을 한 번의 쓰기로 넣는다. 하나라도 잘못되면 아무것도 넣지 않는다.
 * total: 영수증의 실제 결제 금액. 지출 합계(수입은 뺌)와 다르면 거절한다.
 */
export function addEntries(inputs: NewEntry[], { auto = false, total }: { auto?: boolean; total?: number } = {}): Promise<Entry[]> {
  return exclusive(async () => {
    const { year } = split(inputs[0].date), book = getBook(year);
    if (inputs.some((x) => split(x.date).year !== year)) throw new AppError("한 번에 넣는 내역은 모두 같은 연도여야 합니다.");
    const sum = inputs.reduce((t, x) => t + (x.type === "expense" ? x.amount : -x.amount), 0);
    if (total !== undefined && sum !== total)
      throw new AppError(`내역 합계 ${sum}원이 결제 금액 ${total}원과 다릅니다. 빠진 품목, 수량, 할인을 확인하세요. 아무것도 넣지 않았습니다.`);
    const months = new Map<number, { at: number; values: RowValues }[]>();
    for (const [at, input] of inputs.entries()) {
      const { month } = split(input.date);
      const values: RowValues = {
        date: toSerial(input.date), description: input.description,
        income: input.type === "income" ? input.amount : null, expense: input.type === "expense" ? input.amount : null,
        category: input.category, merchant: input.merchant, note: input.note, card: input.card, auto: auto ? AUTO_MARK : null,
      };
      checkFields(book, values);
      await checkOptions(year, month, input);
      months.set(month, [...(months.get(month) ?? []), { at, values }]);
    }
    const requests: SheetRequest[] = [], placed: { at: number; month: number; row: number; tab: Tab }[] = [];
    for (const [month, list] of months) {
      const tab = await tabOf(book, month), r = await appendRequests(book, tab, list.map((x) => x.values));
      requests.push(...r.requests);
      list.forEach((x, i) => placed.push({ at: x.at, month, row: r.row + i, tab }));
    }
    await sheets().write(book.spreadsheetId, requests);
    clearHistory();
    const out: Entry[] = [];
    for (const month of months.keys()) {
      const mine = placed.filter((p) => p.month === month), from = mine[0].row, { tab } = mine[0];
      const rows = await sheets().read(book.spreadsheetId, `${q(tab)}!A${from}:${lastColumn(book.columns)}${from + mine.length - 1}`, "UNFORMATTED_VALUE");
      mine.forEach((p, i) => { out[p.at] = parse(year, month, p.row, toRow(book, rows[i])); });
    }
    return out;
  });
}

async function locate(entryId: string, rev: string) {
  const [year, month, row] = entryId.split("-").map(Number), book = getBook(year);
  if (row < book.firstRow) throw new AppError("수정할 수 없는 행입니다.");
  const tab = await tabOf(book, month);
  const raw = toRow(book, row <= tab.rowCount ? (await sheets().read(book.spreadsheetId, rowRange(book, tab, row), "UNFORMATTED_VALUE"))[0] : []);
  if (!hasEntry(raw) || revOf(raw) !== rev)
    throw new AppError("그 사이 시트에서 내용이 바뀌었습니다. 새로고침한 뒤 다시 시도하세요.", 409);
  return { year, month, row, book, id: book.spreadsheetId, tab, raw, entry: parse(year, month, row, raw) };
}
/**
 * 오른쪽 정기지출 표가 같은 행을 쓰므로 행을 삭제하지 않고 내역 칸만 비운다. 잔고 수식은 남긴다.
 * 자동화 칸은 이 앱이 남긴 표시일 때만 함께 지운다.
 */
const clearRequests = ({ book, tab, row, raw }: { book: Book; tab: Tab; row: number; raw: Row }) =>
  [...EDITABLE, ...(str(raw.auto) === AUTO_MARK ? (["auto"] as const) : [])].flatMap((f) =>
    book.columns[f] ? [put(tab.sheetId, row, colIndex(book.columns[f]), [undefined])] : []);

export function updateEntry(entryId: string, rev: string, patch: EntryPatch): Promise<Entry> {
  return exclusive(async () => {
    const cur = await locate(entryId, rev), { entry } = cur;
    const both = entry.income !== 0 && entry.expense !== 0;
    const curType = entry.income !== 0 && entry.expense === 0 ? "income" : "expense";
    const type = patch.type ?? curType, amount = patch.amount ?? (curType === "income" ? entry.income : entry.expense);
    const moneyChanged = type !== curType || amount !== (curType === "income" ? entry.income : entry.expense);
    if (both && moneyChanged) throw new AppError("수입과 지출이 함께 적힌 행의 금액은 시트에서 직접 수정하세요.");

    const target = patch.date && patch.date !== entry.date ? split(patch.date) : { year: cur.year, month: cur.month };
    const moved = target.year !== cur.year || target.month !== cur.month;
    if (target.year !== cur.year) throw new AppError("다른 연도의 가계부로는 옮길 수 없습니다. 새로 등록하세요.");
    // 바꾼 값만 검사한다. 예전에 직접 적은 값 때문에 다른 칸 수정이 막히지 않게 한다.
    await checkOptions(target.year, target.month, {
      type: patch.category !== undefined || patch.type !== undefined ? type : undefined,
      category: patch.category ?? (patch.type !== undefined ? entry.category : undefined), card: patch.card,
    });

    const changes: Partial<RowValues> = {};
    if (patch.date && patch.date !== entry.date) changes.date = toSerial(patch.date);
    if (moneyChanged) {
      changes.income = type === "income" ? amount : null;
      changes.expense = type === "expense" ? amount : null;
    }
    for (const f of ["description", "category", "merchant", "note", "card"] as const)
      if (patch[f] !== undefined && patch[f] !== entry[f]) changes[f] = patch[f];
    if (!Object.keys(changes).length) return entry;
    checkFields(cur.book, changes);

    if (moved) {
      const base = Object.fromEntries([...EDITABLE, "auto" as const].map((f) => {
        const v = cur.raw[f];
        return [f, blank(v) || (f === "auto" && str(v) !== AUTO_MARK) ? null : typeof v === "number" ? v : String(v)];
      })) as RowValues;
      const { row, requests } = await appendRequests(cur.book, await tabOf(cur.book, target.month), [{ ...base, ...changes }]);
      await sheets().write(cur.id, [...requests, ...clearRequests(cur)]);
      clearHistory();
      return readEntry(cur.book, target.month, row);
    }
    await sheets().write(cur.id, (Object.keys(changes) as Field[]).flatMap((f) =>
      cur.book.columns[f] ? [put(cur.tab.sheetId, cur.row, colIndex(cur.book.columns[f]), [toCell(changes[f]!)])] : []));
    clearHistory();
    return readEntry(cur.book, cur.month, cur.row);
  });
}

export function deleteEntry(entryId: string, rev: string): Promise<void> {
  return exclusive(async () => {
    const cur = await locate(entryId, rev);
    await sheets().write(cur.id, clearRequests(cur));
    clearHistory();
  });
}

export type Past = { date: string; type: "expense" | "income"; description: string; amount: number; category: string; merchant: string; card: string };
let history: { at: number; value: Past[] } | null = null;
let historyVersion = 0;
const clearHistory = () => { history = null; historyVersion++; };
/** 설정이나 시트를 직접 바꾼 뒤 부른다. */
export const clearCaches = () => { clearHistory(); optionCache.clear(); };

/** 적요 자동완성용. 등록된 모든 연도의 내역을 최근 순으로, 같은 내용은 한 번만 돌려준다. */
export async function pastEntries(): Promise<Past[]> {
  if (history && Date.now() - history.at < 5 * 60_000) return history.value;
  const version = historyVersion;
  const all = await Promise.all(years().map((y) => getYear(y).catch((e) => { console.error(`${y}년 지난 내역`, e); return []; })));
  const seen = new Set<string>(), value: Past[] = [];
  const list = all.flat().flatMap((m) => m.entries).filter((e) => e.description).sort((a, b) => ((a.date ?? "") < (b.date ?? "") ? 1 : -1));
  for (const e of list) {
    const type = e.income !== 0 && e.expense === 0 ? "income" as const : "expense" as const;
    const p = { type, description: e.description, amount: type === "income" ? e.income : e.expense, category: e.category, merchant: e.merchant, card: e.card };
    const key = JSON.stringify(p);
    if (seen.has(key)) continue;
    seen.add(key); value.push({ date: e.date ?? "", ...p });
    if (value.length >= 1000) break;
  }
  if (version === historyVersion) history = { at: Date.now(), value };
  return value;
}
