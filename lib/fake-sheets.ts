import { colIndex, colLetter, detectColumns } from "./columns";
import type { Cell, CellValue, GridCell, GridData, SheetRequest, SheetsApi, Tab } from "./sheets";

const HEADERS = ["날짜", "적요", "수입", "지출", "범주", "잔고", "구매처", "비고", "카드", "자동화"];
const CATEGORIES = ["유흥", "종교", "교통", "식대", "취미", "간식", "통신", "의료", "생활", "차량", "경조사", "외식", "육아", "공과금", "이자", "기타", "정기지출"];
const CARDS = ["신한카드", "삼성카드", "현대카드"];
const isCat = (h: string) => h === "범주" || h === "분류", isDate = (h: string) => h === "날짜" || h === "일자";
const split = (a1: string) => { const [, c, r] = /^([A-Z]+)(\d+)$/.exec(a1)!; return { c: colIndex(c), r: Number(r) - 1 }; };
const join = (r: number, c: number) => colLetter(c) + (r + 1);

/** 실제 월 탭의 구조를 흉내 낸 메모리 시트. 테스트와 데모에서만 쓴다. 수식은 더하기·빼기와 SUM만 계산한다. */
export class FakeSheets implements SheetsApi {
  grids = new Map<number, Map<string, Cell>>();
  formats = new Map<number, Map<string, Partial<GridCell>>>();
  tabs: Tab[] = [];
  /** 다른 ID로 열리는 시트 */
  others = new Map<string, FakeSheets>();
  private headers: string[];
  constructor(rowCount = 1040, { headers = HEADERS, tabTitle = (m: number) => `${m}월`, title = "데모 가계부" } = {}) {
    this.headers = headers; this.title = title;
    const map = detectColumns(headers), L = (k: "date" | "income" | "expense" | "balance") => map[k] ?? "Z";
    for (let m = 1; m <= 12; m++) {
      this.tabs.push({ title: tabTitle(m), sheetId: m, rowCount, colCount: 20 });
      const t = new Map<string, Cell>();
      headers.forEach((h, i) => t.set(`${colLetter(i)}1`, h));
      const [I, E, B] = [L("income"), L("expense"), L("balance")];
      t.set(`${L("date")}2`, "총액"); t.set(`${I}2`, `=SUM(${I}3:${I}64875)`); t.set(`${E}2`, `=SUM(${E}3:${E}64870)`);
      if (map.balance) { t.set(`${B}2`, `=${I}2-${E}2`); t.set(`${B}3`, `=${I}3`); t.set(`${B}4`, `=${B}3+${I}4-${E}4`); }
      this.grids.set(m, t); this.formats.set(m, new Map());
    }
  }
  title: string;
  cell(m: number, a1: string) { return this.grids.get(m)!.get(a1); }
  private at(id: string): FakeSheets { return this.others.get(id) ?? this; }

  private value(m: number, a1: string): Cell {
    const v = this.cell(m, a1);
    if (typeof v !== "string" || !v.startsWith("=")) return v;
    const sum = /^=SUM\(([A-Z]+)(\d+):/.exec(v);
    if (sum) {
      let s = 0;
      for (const k of this.grids.get(m)!.keys()) { const p = split(k); if (colLetter(p.c) === sum[1] && p.r + 1 >= Number(sum[2])) s += Number(this.value(m, k)) || 0; }
      return s;
    }
    let total = 0;
    for (const [, sign, ref, num] of v.slice(1).matchAll(/([+-]?)(?:([A-Z]+\d+)|(\d+))/g))
      total += (sign === "-" ? -1 : 1) * (Number(ref ? this.value(m, ref) : num) || 0);
    return total;
  }
  async info(id: string): Promise<{ title: string; tabs: Tab[] }> { const s = this.at(id); return { title: s.title, tabs: s.tabs.map((t) => ({ ...t })) }; }
  private range(range: string) {
    const [, title, c1, r1, c2, r2] = /^'(.+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$/.exec(range)!;
    const tab = this.tabs.find((t) => t.title === title)!, g = this.grids.get(tab.sheetId)!;
    const end = c2 === undefined ? Number(r1) : r2 ? Number(r2) : Math.max(2, ...[...g.keys()].map((k) => split(k).r + 1));
    return { tab, g, r1: Number(r1) - 1, r2: end, c1: colIndex(c1), c2: colIndex(c2 ?? c1) + 1 };
  }
  async read(id: string, range: string, render: "UNFORMATTED_VALUE" | "FORMULA"): Promise<Cell[][]> {
    const s = this.at(id), x = s.range(range), out: Cell[][] = [];
    for (let r = x.r1; r < x.r2; r++)
      out.push(Array.from({ length: x.c2 - x.c1 }, (_, i) => (render === "FORMULA" ? s.cell(x.tab.sheetId, join(r, x.c1 + i)) : s.value(x.tab.sheetId, join(r, x.c1 + i))) ?? ""));
    return out;
  }
  readMany(id: string, ranges: string[]) { return Promise.all(ranges.map((r) => this.read(id, r, "UNFORMATTED_VALUE"))); }
  async dropdown(id: string, cell: string) {
    const s = this.at(id), h = s.headers[s.range(cell).c1];
    return isCat(h) ? CATEGORIES : h === "카드" ? CARDS : [];
  }
  async grid(id: string, range: string): Promise<GridData> {
    const s = this.at(id), x = s.range(range), m = x.tab.sheetId, rows: GridCell[][] = [];
    for (let r = x.r1; r < x.r2; r++)
      rows.push(Array.from({ length: x.c2 - x.c1 }, (_, i): GridCell => {
        const c = x.c1 + i, k = join(r, c), raw = s.cell(m, k), v = s.value(m, k), f = s.formats.get(m)!.get(k), h = r > 1 && m <= 12 ? s.headers[c] : "";
        const date = isDate(h) && typeof v === "number";
        return {
          v: v === undefined ? undefined : date ? new Date(Date.UTC(1899, 11, 30) + v * 86_400_000).toISOString().slice(0, 10) : typeof v === "number" ? v.toLocaleString("ko-KR") : String(v),
          e: raw === undefined ? undefined : typeof raw === "number" ? { numberValue: raw } : String(raw).startsWith("=") ? { formulaValue: String(raw) } : { stringValue: String(raw) },
          num: typeof v === "number" ? 1 : undefined, nf: date ? "DATE" : undefined, bold: r === 0 ? 1 : undefined, bg: r === 0 ? "#d9ead3" : undefined,
          list: isCat(h) ? CATEGORIES : h === "카드" ? CARDS : undefined, strict: isCat(h) || h === "카드" ? 1 : undefined, ...f,
        };
      }));
    return { rows, merges: [], widths: Array(x.c2 - x.c1).fill(100), hiddenRows: [], hiddenCols: [] };
  }
  async type(id: string, range: string, values: string[][]) {
    const s = this.at(id), x = s.range(range);
    values.forEach((row, i) => row.forEach((v, j) => {
      const k = join(x.r1 + i, x.c1 + j);
      if (v === "") x.g.delete(k);
      else if (/^\d{4}-\d{2}-\d{2}$/.test(v)) x.g.set(k, Date.parse(v) / 86_400_000 + 25569);
      else x.g.set(k, /^-?[\d,]+(\.\d+)?$/.test(v) ? Number(v.replace(/,/g, "")) : v);
    }));
  }
  async write(id: string, requests: SheetRequest[]) { for (const q of requests) this.at(id).apply(q); }

  private apply(q: SheetRequest) {
    const [kind, a] = Object.entries(q)[0], tabOf = (n: number) => this.tabs.find((t) => t.sheetId === n)!;
    const add = (title: string, i = this.tabs.length, from?: number) => {
      const sheetId = Math.max(...this.tabs.map((t) => t.sheetId)) + 1;
      this.tabs.splice(i, 0, { title, sheetId, rowCount: from ? tabOf(from).rowCount : 1000, colCount: 26 });
      this.grids.set(sheetId, new Map(from ? this.grids.get(from) : [])); this.formats.set(sheetId, new Map());
    };
    /** 수식 안의 참조까지 옮기지는 않는다. */
    const shift = (sheetId: number, dim: string, from: number, by: number) => {
      const old = this.grids.get(sheetId)!, next = new Map<string, Cell>();
      for (const [k, v] of old) {
        const p = split(k), i = dim === "ROWS" ? p.r : p.c;
        if (by < 0 && i >= from && i < from - by) continue;
        const d = i >= from ? by : 0;
        next.set(dim === "ROWS" ? join(p.r + d, p.c) : join(p.r, p.c + d), v);
      }
      this.grids.set(sheetId, next); tabOf(sheetId)[dim === "ROWS" ? "rowCount" : "colCount"] += by;
    };
    switch (kind) {
      case "appendDimension": tabOf(a.sheetId)[a.dimension === "ROWS" ? "rowCount" : "colCount"] += a.length; return;
      case "insertDimension": return shift(a.range.sheetId, a.range.dimension, a.range.startIndex, a.range.endIndex - a.range.startIndex);
      case "deleteDimension": return shift(a.range.sheetId, a.range.dimension, a.range.startIndex, a.range.startIndex - a.range.endIndex);
      case "addSheet": return add(a.properties.title);
      case "duplicateSheet": return add(a.newSheetName, a.insertSheetIndex, a.sourceSheetId);
      case "updateSheetProperties": tabOf(a.properties.sheetId).title = a.properties.title; return;
      case "deleteSheet": this.tabs = this.tabs.filter((t) => t.sheetId !== a.sheetId); return;
      case "repeatCell": {
        const f = a.cell.userEnteredFormat, t = f.textFormat ?? {}, m = this.formats.get(a.range.sheetId)!;
        for (let r = a.range.startRowIndex; r < a.range.endRowIndex; r++)
          for (let c = a.range.startColumnIndex; c < a.range.endColumnIndex; c++)
            m.set(join(r, c), { ...m.get(join(r, c)), ...("bold" in t ? { bold: t.bold ? 1 : undefined } : {}), ...(f.horizontalAlignment ? { align: f.horizontalAlignment } : {}) });
        return;
      }
      case "copyPaste": {
        const s = a.source, d = a.destination, g = this.grids.get(s.sheetId)!, src = new Map(g);
        for (let r = d.startRowIndex; r < d.endRowIndex; r++)
          for (let c = d.startColumnIndex; c < d.endColumnIndex; c++) {
            const v = src.get(join(s.startRowIndex + ((r - d.startRowIndex) % (s.endRowIndex - s.startRowIndex)), s.startColumnIndex + ((c - d.startColumnIndex) % (s.endColumnIndex - s.startColumnIndex))));
            if (v === undefined) g.delete(join(r, c)); else g.set(join(r, c), v);
          }
        return;
      }
      case "updateCells": {
        const g = this.grids.get(a.start.sheetId)!;
        a.rows.forEach((row: { values: { userEnteredValue?: CellValue }[] }, i: number) => row.values.forEach((c, j) => {
          const k = join(a.start.rowIndex + i, a.start.columnIndex + j), v = c.userEnteredValue;
          if (a.start.rowIndex + i >= tabOf(a.start.sheetId).rowCount) throw new Error("grid limits");
          if (!v) g.delete(k); else g.set(k, v.formulaValue ?? v.numberValue ?? v.boolValue ?? v.stringValue);
        }));
        return;
      }
      default: throw new Error(`FakeSheets: ${kind} 미지원`);
    }
  }
}
/** 데모에서 연동해 볼 수 있는, 열 순서와 탭 이름이 다른 다른 해 시트 */
export function demoSheets() {
  const s = new FakeSheets();
  s.others.set("demo2026", new FakeSheets(500, { title: "데모 2026", headers: ["일자", "카드", "내용", "분류", "사용처", "출금", "입금"], tabTitle: (m) => `2026-${String(m).padStart(2, "0")}` }));
  return s;
}
