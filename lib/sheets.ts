import { readFile } from "node:fs/promises";
import { SignJWT, importPKCS8 } from "jose";
import { env, isDemo } from "./config";
import { AppError } from "./errors";
import { demoSheets } from "./fake-sheets";

export type Cell = string | number | boolean | null | undefined;
export type CellValue = { stringValue?: string; numberValue?: number; formulaValue?: string; boolValue?: boolean };
/** batchUpdate 요청 하나. 종류가 많아 모양은 만드는 쪽(ledger, grid)에서 책임진다. */
export type SheetRequest = Record<string, any>;
export type Tab = { title: string; sheetId: number; rowCount: number; colCount: number; hidden?: boolean };
export type GridCell = {
  /** 화면에 보이는 글자 / 실제로 입력된 값 */
  v?: string; e?: CellValue; num?: 1; bold?: 1; italic?: 1; strike?: 1; align?: string; fg?: string; bg?: string; nf?: string;
  /** 드롭다운 목록 */
  list?: string[]; strict?: 1;
};
export type Merge = { r1: number; c1: number; r2: number; c2: number };
export type GridData = { rows: GridCell[][]; merges: Merge[]; widths: number[]; hiddenRows: number[]; hiddenCols: number[] };

export interface SheetsApi {
  info(id: string): Promise<{ title: string; tabs: Tab[] }>;
  read(id: string, range: string, render: "UNFORMATTED_VALUE" | "FORMULA"): Promise<Cell[][]>;
  readMany(id: string, ranges: string[], render: "UNFORMATTED_VALUE" | "FORMATTED_VALUE"): Promise<Cell[][][]>;
  /** 셀 드롭다운(데이터 확인)에 등록된 목록 */
  dropdown(id: string, cell: string): Promise<string[]>;
  grid(id: string, range: string): Promise<GridData>;
  /** 구글 시트에 직접 타이핑한 것처럼 해석해서 쓴다 */
  type(id: string, range: string, values: string[][]): Promise<void>;
  write(id: string, requests: SheetRequest[]): Promise<void>;
}

const API = "https://sheets.googleapis.com/v4/spreadsheets";

class GoogleSheets implements SheetsApi {
  private token?: { value: string; exp: number };

  private async accessToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    const key = JSON.parse(await readFile(env("GOOGLE_SERVICE_ACCOUNT_FILE"), "utf8"));
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/spreadsheets" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(key.client_email).setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt().setExpirationTime("1h")
      .sign(await importPKCS8(key.private_key, "RS256"));
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    });
    if (!res.ok) {
      console.error("service account token", res.status, await res.text());
      throw new AppError("구글 서비스 계정 인증에 실패했습니다.", 502);
    }
    const j = await res.json();
    this.token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return this.token.value;
  }

  private async call(path: string, body?: unknown): Promise<any> {
    const res = await fetch(`${API}/${path}`, {
      method: body ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return res.json();
    console.error("sheets api", res.status, await res.text());
    if (res.status === 403 || res.status === 404)
      throw new AppError("시트에 접근할 수 없습니다. 서비스 계정에 편집자 권한으로 공유했는지 확인하세요.", 502);
    if (res.status === 429) throw new AppError("구글 시트 요청이 많습니다. 잠시 후 다시 시도하세요.", 503);
    if (res.status === 400) throw new AppError("구글 시트가 이 작업을 받아들이지 않았습니다. 범위나 값을 확인하세요.");
    throw new AppError("구글 시트 요청에 실패했습니다.", 502);
  }

  async info(id: string) {
    const j = await this.call(`${id}?fields=properties.title,sheets.properties(title,sheetId,sheetType,hidden,gridProperties(rowCount,columnCount))`);
    return {
      title: j.properties.title,
      tabs: j.sheets.filter((s: any) => s.properties.gridProperties).map((s: any): Tab => ({
        title: s.properties.title, sheetId: s.properties.sheetId ?? 0, hidden: s.properties.hidden,
        rowCount: s.properties.gridProperties.rowCount ?? 0, colCount: s.properties.gridProperties.columnCount ?? 0,
      })),
    };
  }
  async read(id: string, range: string, render: "UNFORMATTED_VALUE" | "FORMULA") {
    const q = new URLSearchParams({ valueRenderOption: render, dateTimeRenderOption: "SERIAL_NUMBER" });
    return (await this.call(`${id}/values/${encodeURIComponent(range)}?${q}`)).values ?? [];
  }
  async readMany(id: string, ranges: string[], render: "UNFORMATTED_VALUE" | "FORMATTED_VALUE") {
    if (!ranges.length) return [];
    const q = new URLSearchParams({ valueRenderOption: render, dateTimeRenderOption: "SERIAL_NUMBER" });
    for (const r of ranges) q.append("ranges", r);
    return (await this.call(`${id}/values:batchGet?${q}`)).valueRanges.map((v: any) => v.values ?? []);
  }
  async dropdown(id: string, cell: string) {
    const q = new URLSearchParams({ ranges: cell, fields: "sheets.data.rowData.values.dataValidation.condition" });
    const j = await this.call(`${id}?${q}`);
    const c = j.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values?.[0]?.dataValidation?.condition;
    if (c?.type === "ONE_OF_LIST") return c.values.map((v: any) => v.userEnteredValue);
    if (c?.type !== "ONE_OF_RANGE") return [];
    // 시트 이름 없는 범위는 드롭다운이 있는 탭을 가리킨다.
    const ref = String(c.values[0].userEnteredValue).replace(/^=/, "");
    const rows: Cell[][] = await this.read(id, ref.includes("!") ? ref : `${cell.slice(0, cell.lastIndexOf("!"))}!${ref}`, "UNFORMATTED_VALUE");
    return [...new Set(rows.flat().map((v) => String(v ?? "").trim()).filter(Boolean))];
  }
  async grid(id: string, range: string): Promise<GridData> {
    const q = new URLSearchParams({
      ranges: range,
      fields: "sheets(merges,data(startRow,startColumn,columnMetadata(pixelSize,hiddenByUser),rowMetadata(hiddenByUser,hiddenByFilter)," +
        "rowData.values(formattedValue,userEnteredValue,effectiveValue,effectiveFormat(backgroundColor,horizontalAlignment,numberFormat.type," +
        "textFormat(bold,italic,strikethrough,foregroundColor)),dataValidation(strict,condition))))",
    });
    const s = (await this.call(`${id}?${q}`)).sheets[0], d = s.data[0];
    const hex = (c?: { red?: number; green?: number; blue?: number }) =>
      c && "#" + [c.red, c.green, c.blue].map((x) => Math.round((x ?? 0) * 255).toString(16).padStart(2, "0")).join("");
    const hidden = (list: any[] = [], start = 0) => list.flatMap((m, i) => (m.hiddenByUser || m.hiddenByFilter ? [i + start] : []));
    return {
      rows: (d.rowData ?? []).map((r: any) => (r.values ?? []).map((c: any): GridCell => {
        const f = c.effectiveFormat ?? {}, t = f.textFormat ?? {}, bg = hex(f.backgroundColor), fg = hex(t.foregroundColor), dv = c.dataValidation;
        return {
          v: c.formattedValue, e: c.userEnteredValue, num: c.effectiveValue?.numberValue !== undefined ? 1 : undefined,
          bold: t.bold ? 1 : undefined, italic: t.italic ? 1 : undefined, strike: t.strikethrough ? 1 : undefined,
          align: f.horizontalAlignment, bg: bg === "#ffffff" ? undefined : bg, fg: fg === "#000000" ? undefined : fg, nf: f.numberFormat?.type,
          list: dv?.condition?.type === "ONE_OF_LIST" ? dv.condition.values.map((v: any) => v.userEnteredValue)
            : dv?.condition?.type === "BOOLEAN" ? ["TRUE", "FALSE"] : undefined,
          strict: dv?.strict ? 1 : undefined,
        };
      })),
      merges: (s.merges ?? []).map((m: any) => ({ r1: m.startRowIndex ?? 0, c1: m.startColumnIndex ?? 0, r2: m.endRowIndex, c2: m.endColumnIndex })),
      widths: (d.columnMetadata ?? []).map((m: any) => m.pixelSize ?? 100),
      hiddenRows: hidden(d.rowMetadata, d.startRow), hiddenCols: hidden(d.columnMetadata, d.startColumn),
    };
  }
  async type(id: string, range: string, values: string[][]) {
    await this.call(`${id}/values:batchUpdate`, { valueInputOption: "USER_ENTERED", data: [{ range, values }] });
  }
  async write(id: string, requests: SheetRequest[]) {
    await this.call(`${id}:batchUpdate`, { requests });
  }
}

const g = globalThis as unknown as { __sheets?: SheetsApi };
export const sheets = (): SheetsApi => (g.__sheets ??= isDemo() ? demoSheets() : new GoogleSheets());
export const setSheets = (s: SheetsApi) => { g.__sheets = s; };
