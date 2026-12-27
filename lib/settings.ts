import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { colIndex, DEFAULT_COLUMNS, FIELDS, type Book, type Columns, type FieldKey } from "./columns";
import { envBooks, settingsFile } from "./config";
import { AppError } from "./errors";

const letter = z.string().trim().toUpperCase().regex(/^[A-Z]{1,2}$/, "열은 A~ZZ로 적어주세요.");
export const bookSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  spreadsheetId: z.string().regex(/^[\w-]{3,200}$/),
  tabPattern: z.string().trim().min(1).max(60).refine((s) => /\{mm?\}/.test(s), "탭 이름에 {m} 또는 {mm}이 있어야 합니다."),
  headerRow: z.number().int().min(1).max(100),
  firstRow: z.number().int().min(2).max(200),
  columns: z.object(Object.fromEntries(FIELDS.map((f) => [f.key, letter.nullable()])) as Record<FieldKey, z.ZodNullable<typeof letter>>),
}).superRefine((b, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (b.firstRow <= b.headerRow) fail("내역 시작 행은 머리글 행보다 아래여야 합니다.");
  const seen = new Map<string, string>();
  for (const f of FIELDS) {
    const c = b.columns[f.key];
    if (!c) { if (f.required) fail(`'${f.label}' 열은 꼭 지정해야 합니다.`); continue; }
    if (seen.has(c)) fail(`${c}열이 '${seen.get(c)}'와(과) '${f.label}'에 함께 지정되었습니다.`);
    seen.set(c, f.label);
  }
});

const fileSchema = z.object({ books: z.array(bookSchema) });

/** 웹에서 한 번이라도 저장하면 설정 파일이, 그전에는 LEDGER_BOOKS가 기준이다. */
export function books(): Book[] {
  let raw: string;
  try { raw = readFileSync(settingsFile(), "utf8"); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return envBooks().map(([year, spreadsheetId]) => ({
      year, spreadsheetId, tabPattern: "{m}월", headerRow: 1, firstRow: 3, columns: { ...DEFAULT_COLUMNS },
    }));
  }
  // 파일이 깨졌을 때 조용히 기본값으로 돌아가면 엉뚱한 열에 쓸 수 있으므로 멈춘다.
  try { return fileSchema.parse(JSON.parse(raw)).books.sort((a, b) => a.year - b.year); }
  catch (e) { console.error("settings file", e); throw new AppError("설정 파일을 읽을 수 없습니다. data/settings.json을 확인하세요.", 500); }
}
export function getBook(year: number): Book {
  const all = books(), b = all.find((x) => x.year === year);
  if (!b) throw new AppError(`${year}년 가계부가 등록되어 있지 않습니다. (등록된 연도: ${all.map((x) => x.year).join(", ") || "없음"})`);
  return b;
}
function save(list: Book[]) {
  const file = settingsFile(), tmp = `${file}.tmp`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(tmp, JSON.stringify({ books: list }, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}
/** replaces: 연도를 바꿔 저장할 때의 원래 연도 */
export function saveBook(book: Book, replaces?: number) {
  const rest = books().filter((b) => b.year !== replaces);
  if (book.year !== replaces && rest.some((b) => b.year === book.year)) throw new AppError(`${book.year}년 가계부가 이미 있습니다.`, 409);
  save([...rest, book].sort((a, b) => a.year - b.year));
}
export function removeBook(year: number) {
  getBook(year);
  save(books().filter((b) => b.year !== year));
}
export const lastColumn = (c: Columns) =>
  Object.values(c).reduce<string>((m, x) => (x && colIndex(x) > colIndex(m) ? x : m), "A");
