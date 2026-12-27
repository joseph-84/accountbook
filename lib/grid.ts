import { z } from "zod";
import { colLetter } from "./columns";
import { AppError } from "./errors";
import { clearCaches, exclusive, quote } from "./ledger";
import { getBook } from "./settings";
import { sheets, type CellValue, type GridCell, type SheetRequest, type Tab } from "./sheets";

const MAX_CELLS = 20_000;
const index = z.number().int().min(0).max(100_000);
/** r2, c2는 포함하지 않는다(시트 API와 같음). */
const rect = z.object({ r1: index, c1: index, r2: index, c2: index }).refine((r) => r.r2 > r.r1 && r.c2 > r.c1, "범위가 잘못되었습니다.");
export type Rect = z.infer<typeof rect>;
const entered = z.union([
  z.object({ stringValue: z.string().max(50_000) }).strict(), z.object({ numberValue: z.number() }).strict(),
  z.object({ formulaValue: z.string().max(50_000) }).strict(), z.object({ boolValue: z.boolean() }).strict(),
]).nullable();
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const title = z.string().trim().min(1).max(100);
const dim = z.enum(["ROWS", "COLUMNS"]);
const count = z.number().int().min(1).max(1000);

export const actionSchema = z.discriminatedUnion("kind", [
  /** 직접 입력한 것과 같게 해석 */
  z.object({ kind: z.literal("set"), at: z.object({ r: index, c: index }), values: z.array(z.array(z.string().max(50_000))).min(1) }),
  /** 되돌리기: 원래 입력값 그대로 */
  z.object({ kind: z.literal("restore"), at: z.object({ r: index, c: index }), values: z.array(z.array(entered)).min(1) }),
  z.object({ kind: z.literal("copy"), from: rect, to: rect }),
  z.object({
    kind: z.literal("format"), rect,
    bold: z.boolean().optional(), italic: z.boolean().optional(), strike: z.boolean().optional(),
    align: z.enum(["LEFT", "CENTER", "RIGHT"]).optional(), fg: color.optional(), bg: color.nullable().optional(),
    number: z.enum(["plain", "won", "percent", "date", "text"]).optional(),
  }),
  z.object({ kind: z.literal("merge"), rect }), z.object({ kind: z.literal("unmerge"), rect }),
  z.object({ kind: z.literal("sort"), rect, col: index, desc: z.boolean() }),
  z.object({ kind: z.literal("insert"), dim, at: index, count }),
  z.object({ kind: z.literal("delete"), dim, at: index, count }),
  z.object({ kind: z.literal("addTab"), title }), z.object({ kind: z.literal("duplicateTab"), title }),
  z.object({ kind: z.literal("renameTab"), title }), z.object({ kind: z.literal("deleteTab") }),
]);
export type Action = z.infer<typeof actionSchema>;
export const sheetActionSchema = z.object({
  year: z.number().int(), sheetId: z.number().int(), action: actionSchema,
  /** 사용자가 보고 있던 값. 그 사이 바뀌었으면 실행하지 않는다. */
  seen: z.object({ r: index, c: index, values: z.array(z.array(entered)).max(5000) }).optional(),
});
export type ActionResult = { at?: { r: number; c: number }; before?: (CellValue | null)[][]; after?: (CellValue | null)[][]; sheetId?: number };

const a1 = (tab: Tab, r: Rect) => `${quote(tab.title)}!${colLetter(r.c1)}${r.r1 + 1}:${colLetter(r.c2 - 1)}${r.r2}`;
const range = (sheetId: number, r: Rect) =>
  ({ sheetId, startRowIndex: r.r1, endRowIndex: r.r2, startColumnIndex: r.c1, endColumnIndex: r.c2 });

export async function openSheet(year: number, sheetId: number | null, from: number, rows: number) {
  const book = getBook(year), { title, tabs } = await sheets().info(book.spreadsheetId);
  const tab = tabs.find((t) => t.sheetId === sheetId) ?? tabs.find((t) => !t.hidden) ?? tabs[0];
  if (from >= tab.rowCount) throw new AppError("더 불러올 행이 없습니다.");
  const r = { r1: from, c1: 0, r2: Math.min(from + rows, tab.rowCount), c2: tab.colCount };
  const grid = await sheets().grid(book.spreadsheetId, a1(tab, r));
  return { title, url: `https://docs.google.com/spreadsheets/d/${book.spreadsheetId}/edit#gid=${tab.sheetId}`, tabs, tab, from, to: r.r2, ...grid };
}
export type SheetPage = Awaited<ReturnType<typeof openSheet>>;

const NUMBER: Record<string, object> = {
  plain: { type: "NUMBER", pattern: "0.##########" }, won: { type: "NUMBER", pattern: "#,##0" }, percent: { type: "PERCENT", pattern: "0.0%" },
  date: { type: "DATE", pattern: "yyyy-mm-dd" }, text: { type: "TEXT", pattern: "@" },
};
const rgb = (hex: string) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });

function formatRequest(sheetId: number, a: Extract<Action, { kind: "format" }>): SheetRequest {
  const f: any = {}, fields: string[] = [], text: any = {};
  for (const [k, name] of [["bold", "bold"], ["italic", "italic"], ["strike", "strikethrough"]] as const)
    if (a[k] !== undefined) { text[name] = a[k]; fields.push(`textFormat.${name}`); }
  if (a.fg) { text.foregroundColorStyle = { rgbColor: rgb(a.fg) }; fields.push("textFormat.foregroundColorStyle"); }
  if (a.align) { f.horizontalAlignment = a.align; fields.push("horizontalAlignment"); }
  if (a.bg !== undefined) { if (a.bg) f.backgroundColorStyle = { rgbColor: rgb(a.bg) }; fields.push("backgroundColorStyle"); }
  if (a.number) { f.numberFormat = NUMBER[a.number]; fields.push("numberFormat"); }
  if (!fields.length) throw new AppError("바꿀 서식이 없습니다.");
  if (Object.keys(text).length) f.textFormat = text;
  return { repeatCell: { range: range(sheetId, a.rect), cell: { userEnteredFormat: f }, fields: fields.map((x) => `userEnteredFormat.${x}`).join(",") } };
}

const same = (a?: CellValue | null, b?: CellValue | null) => {
  const key = (v?: CellValue | null) => { const e = Object.entries(v ?? {})[0]; return e && e[1] !== "" ? JSON.stringify(e) : ""; };
  return key(a) === key(b);
};
function bounds(at: { r: number; c: number }, values: unknown[][]): Rect {
  return { r1: at.r, c1: at.c, r2: at.r + values.length, c2: at.c + Math.max(1, ...values.map((v) => v.length)) };
}

export function runAction({ year, sheetId, action: a, seen }: z.infer<typeof sheetActionSchema>): Promise<ActionResult> {
  return exclusive(async () => {
    const id = getBook(year).spreadsheetId, api = sheets(), { tabs } = await api.info(id);
    const tab = tabs.find((t) => t.sheetId === sheetId);
    if (!tab) throw new AppError("탭을 찾을 수 없습니다. 새로고침하세요.", 404);

    const read = async (r: Rect) => {
      if ((r.r2 - r.r1) * (r.c2 - r.c1) > MAX_CELLS) throw new AppError("한 번에 처리하기에는 범위가 너무 큽니다.");
      const clip = { ...r, r2: Math.min(r.r2, tab.rowCount), c2: Math.min(r.c2, tab.colCount) };
      const cells: GridCell[][] = clip.r2 > clip.r1 && clip.c2 > clip.c1 ? (await api.grid(id, a1(tab, clip))).rows : [];
      return Array.from({ length: r.r2 - r.r1 }, (_, i) => Array.from({ length: r.c2 - r.c1 }, (_, j) => cells[i]?.[j]));
    };
    const values = (g: (GridCell | undefined)[][]) => g.map((r) => r.map((c) => c?.e ?? null));

    if ((a.kind === "delete" || a.kind === "sort" || a.kind === "copy") && !seen) throw new AppError("화면을 새로고침한 뒤 다시 시도하세요.");
    if (seen?.values.length) {
      const now = await read(bounds({ r: seen.r, c: seen.c }, seen.values));
      if (seen.values.some((row, i) => row.some((v, j) => !same(v, now[i][j]?.e))))
        throw new AppError("그 사이 시트에서 내용이 바뀌었습니다. 새로고침한 뒤 다시 시도하세요.", 409);
    }

    /** 값을 바꾸는 작업은 되돌릴 수 있도록 앞뒤 값을 함께 돌려준다. */
    const edit = async (r: Rect, fn: (before: (GridCell | undefined)[][]) => Promise<void>) => {
      const before = await read(r), grow: SheetRequest[] = [];
      if (r.r2 > tab.rowCount) grow.push({ appendDimension: { sheetId, dimension: "ROWS", length: r.r2 - tab.rowCount } });
      if (r.c2 > tab.colCount) grow.push({ appendDimension: { sheetId, dimension: "COLUMNS", length: r.c2 - tab.colCount } });
      if (grow.length) await api.write(id, grow);
      await fn(before);
      tab.rowCount = Math.max(tab.rowCount, r.r2); tab.colCount = Math.max(tab.colCount, r.c2);
      return { at: { r: r.r1, c: r.c1 }, before: values(before), after: values(await read(r)) };
    };

    let out: ActionResult = {};
    const run = (...requests: SheetRequest[]) => api.write(id, requests);
    const dimension = (d: "ROWS" | "COLUMNS", at: number, n: number) => ({ sheetId, dimension: d, startIndex: at, endIndex: at + n });
    const checkTitle = (t: string) => { if (tabs.some((x) => x.title === t && !(a.kind === "renameTab" && x.sheetId === sheetId))) throw new AppError(`'${t}' 탭이 이미 있습니다.`); };

    switch (a.kind) {
      case "set": {
        const r = bounds(a.at, a.values), width = r.c2 - r.c1;
        out = await edit(r, async (before) => {
          // API로 쓰면 시트의 드롭다운 제한이 적용되지 않으므로 여기서 확인한다.
          a.values.forEach((row, i) => row.forEach((v, j) => {
            const c = before[i][j];
            if (v && c?.strict && c.list && !v.startsWith("=") && !c.list.includes(v))
              throw new AppError(`${colLetter(r.c1 + j)}${r.r1 + i + 1}에는 목록에 있는 값만 넣을 수 있습니다: ${c.list.join(", ")}`);
          }));
          await api.type(id, a1(tab, r), a.values.map((row) => [...row, ...Array(width - row.length).fill("")]));
        });
        break;
      }
      case "restore":
        out = await edit(bounds(a.at, a.values), () => run({
          updateCells: {
            fields: "userEnteredValue", start: { sheetId, rowIndex: a.at.r, columnIndex: a.at.c },
            rows: a.values.map((row) => ({ values: row.map((v) => (v ? { userEnteredValue: v } : {})) })),
          },
        }));
        break;
      case "copy":
        out = await edit(a.to, () => run({ copyPaste: { source: range(sheetId, a.from), destination: range(sheetId, a.to), pasteType: "PASTE_NORMAL" } }));
        break;
      case "sort":
        if (a.col < a.rect.c1 || a.col >= a.rect.c2) throw new AppError("정렬 기준 열이 범위 밖에 있습니다.");
        out = await edit(a.rect, () => run({ sortRange: { range: range(sheetId, a.rect), sortSpecs: [{ dimensionIndex: a.col, sortOrder: a.desc ? "DESCENDING" : "ASCENDING" }] } }));
        break;
      case "format": await run(formatRequest(sheetId, a)); break;
      case "merge": await run({ mergeCells: { range: range(sheetId, a.rect), mergeType: "MERGE_ALL" } }); break;
      case "unmerge": await run({ unmergeCells: { range: range(sheetId, a.rect) } }); break;
      case "insert": await run({ insertDimension: { range: dimension(a.dim, a.at, a.count), inheritFromBefore: a.at > 0 } }); break;
      case "delete": await run({ deleteDimension: { range: dimension(a.dim, a.at, a.count) } }); break;
      case "addTab": checkTitle(a.title); await run({ addSheet: { properties: { title: a.title } } }); break;
      case "duplicateTab": checkTitle(a.title); await run({ duplicateSheet: { sourceSheetId: sheetId, insertSheetIndex: tabs.indexOf(tab) + 1, newSheetName: a.title } }); break;
      case "renameTab": checkTitle(a.title); await run({ updateSheetProperties: { properties: { sheetId, title: a.title }, fields: "title" } }); break;
      case "deleteTab":
        if (tabs.length < 2) throw new AppError("마지막 탭은 삭제할 수 없습니다.");
        await run({ deleteSheet: { sheetId } }); break;
    }
    clearCaches();
    if (a.kind === "addTab" || a.kind === "duplicateTab") out.sheetId = (await api.info(id)).tabs.find((t) => t.title === a.title)?.sheetId;
    return out;
  });
}
