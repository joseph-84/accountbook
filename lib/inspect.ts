import { z } from "zod";
import { colLetter, detectColumns, tabName, type Book, type Inspection } from "./columns";
import { AppError } from "./errors";
import { quote } from "./ledger";
import { sheets, type Cell } from "./sheets";

/** 시트 주소 또는 ID */
export const refSchema = z.string().trim().max(500).transform((s, ctx) => {
  const id = /\/spreadsheets\/d\/([\w-]+)/.exec(s)?.[1] ?? (/^[\w-]{3,200}$/.test(s) ? s : null);
  if (!id) { ctx.addIssue({ code: "custom", message: "구글 시트 주소가 아닙니다." }); return z.NEVER; }
  return id;
});
export const inspectSchema = z.object({
  ref: refSchema, year: z.number().int().min(2000).max(2100),
  tabPattern: z.string().trim().max(60).optional(), headerRow: z.number().int().min(1).max(100).optional(),
});

const PATTERNS = ["{m}월", "{mm}월", "{yyyy}년 {m}월", "{yy}년 {m}월", "{yyyy}-{mm}", "{yyyy}.{mm}", "{yy}.{mm}", "{mm}", "{m}"];
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const text = (v: Cell) => String(v ?? "").trim();

/** 시트를 읽기만 해서 월 탭, 머리글, 열 위치를 추정한다. */
export async function inspect({ ref, year, tabPattern, headerRow }: z.infer<typeof inspectSchema>): Promise<Inspection> {
  const { title, tabs } = await sheets().info(ref);
  const has = (p: string, m: number) => tabs.find((t) => t.title.trim() === tabName(p, year, m));
  const count = (p: string) => MONTHS.filter((m) => has(p, m)).length;
  const pattern = tabPattern || [...PATTERNS].sort((a, b) => count(b) - count(a))[0];
  const found = MONTHS.filter((m) => has(pattern, m));
  if (!found.length)
    throw new AppError(`'${tabName(pattern, year, 1)}' 같은 월별 탭을 찾지 못했습니다. 이 시트의 탭: ${tabs.slice(0, 15).map((t) => t.title).join(", ")}`, 404);
  const tab = has(pattern, found[0])!;
  const all = await sheets().readMany(ref, found.map((m) => `${quote(has(pattern, m)!.title)}!A1:AZ20`), "FORMATTED_VALUE");
  const rows = all[0].map((r) => r.map(text));
  const score = (r: string[] = []) => Object.values(detectColumns(r)).filter(Boolean).length;
  let at = headerRow ? headerRow - 1 : 0;
  if (!headerRow) rows.slice(0, 10).forEach((r, i) => { if (score(r) > score(rows[at])) at = i; });
  const headers = rows[at] ?? [], columns = detectColumns(headers);
  const total = (rows[at + 1] ?? []).some((v) => /^(총액|합계|총계|소계|total)$/i.test(v.replace(/\s/g, "")) );
  const mapped = (r: Cell[] = []) => JSON.stringify(detectColumns(r.map(text)));
  return {
    title, spreadsheetId: ref, tabPattern: pattern, headerRow: at + 1, firstRow: at + (total ? 3 : 2), columns,
    sampleTab: tab.title, headers,
    preview: rows.slice(at + 1, at + 7).map((cells, i) => ({ row: at + 2 + i, cells })),
    missing: MONTHS.filter((m) => !found.includes(m)),
    different: found.filter((_, i) => mapped(all[i][at]) !== JSON.stringify(columns)).map((m) => tabName(pattern, year, m)),
  };
}

/** 저장 전에 서비스 계정으로 실제로 열리는지, 월 탭과 지정한 열이 있는지 확인한다. */
export async function checkBook(book: Book) {
  const { tabs } = await sheets().info(book.spreadsheetId);
  const found = MONTHS.flatMap((m) => tabs.filter((t) => t.title.trim() === tabName(book.tabPattern, book.year, m)));
  if (!found.length) throw new AppError(`'${tabName(book.tabPattern, book.year, 1)}' 탭이 없습니다. 탭 이름 형식을 확인하세요.`);
  for (const c of Object.values(book.columns))
    for (const t of found)
      if (c && !Array.from({ length: t.colCount }, (_, i) => colLetter(i)).includes(c))
        throw new AppError(`'${t.title}' 탭에는 ${c}열이 없습니다.`);
}
