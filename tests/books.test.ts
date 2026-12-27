import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { colIndex, colLetter, DEFAULT_COLUMNS, detectColumns, type Book } from "@/lib/columns";
import { demoSheets, type FakeSheets } from "@/lib/fake-sheets";
import { openSheet, runAction, sheetActionSchema } from "@/lib/grid";
import { checkBook, inspect, inspectSchema } from "@/lib/inspect";
import { addEntries, addEntry, clearCaches, deleteEntry, getMonth, newEntrySchema, pastEntries, updateEntry } from "@/lib/ledger";
import { bookSchema, books, removeBook, saveBook } from "@/lib/settings";
import { setSheets } from "@/lib/sheets";
import { yearStats } from "@/lib/stats";

let s: FakeSheets, file: string;
beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), "ab-")), "settings.json");
  vi.stubEnv("LEDGER_BOOKS", "2027:abc"); vi.stubEnv("NOTE_PRESETS", ""); vi.stubEnv("SETTINGS_FILE", file);
  setSheets((s = demoSheets())); clearCaches();
});
const make = (o: object = {}) => newEntrySchema.parse({ date: "2027-01-03", type: "expense", amount: 52000, description: "장보기", category: "식대", ...o });
const b2026 = async (): Promise<Book> => {
  const i = await inspect(inspectSchema.parse({ ref: "https://docs.google.com/spreadsheets/d/demo2026/edit#gid=0", year: 2026 }));
  return bookSchema.parse({ year: 2026, spreadsheetId: i.spreadsheetId, tabPattern: i.tabPattern, headerRow: i.headerRow, firstRow: i.firstRow, columns: i.columns });
};
const act = (action: object, seen?: object, sheetId = 1) => runAction(sheetActionSchema.parse({ year: 2027, sheetId, action, seen }));

describe("자동화 열", () => {
  it("MCP로 넣으면 O를 남기고 웹에서 넣으면 비워 둔다", async () => {
    expect((await addEntry(make(), { auto: true })).auto).toBe("O");
    await addEntry(make());
    expect(s.cell(1, "J3")).toBe("O"); expect(s.cell(1, "J4")).toBeUndefined();
  });
  it("탭을 옮기면 표시도 옮기고, 삭제하면 이 앱의 표시만 지운다", async () => {
    const a = await addEntry(make(), { auto: true }), b = await updateEntry(a.id, a.rev, { date: "2027-02-01" });
    expect(b.auto).toBe("O"); expect(s.cell(1, "J3")).toBeUndefined(); expect(s.cell(2, "J3")).toBe("O");
    await deleteEntry(b.id, b.rev); expect(s.cell(2, "J3")).toBeUndefined();
    const c = await addEntry(make()); s.grids.get(1)!.set("J3", "직접 적음");
    await deleteEntry(c.id, c.rev); expect(s.cell(1, "J3")).toBe("직접 적음");
  });
});

describe("여러 건 한 번에 추가", () => {
  const items = () => [make({ description: "우유 2개", amount: 6000 }), make({ description: "세제", amount: 9000, category: "생활" }), make({ description: "다음 달", amount: 500, date: "2027-02-01" }), make({ description: "두부", amount: 2000 })];
  it("순서대로 한 번의 쓰기로 넣고 잔고 수식을 잇는다", async () => {
    await addEntry(make()); const spy = vi.spyOn(s, "write");
    const r = await addEntries(items(), { auto: true, total: 17500 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(r.map((e) => [e.id, e.description, e.expense, e.auto])).toEqual([["2027-1-4", "우유 2개", 6000, "O"], ["2027-1-5", "세제", 9000, "O"], ["2027-2-3", "다음 달", 500, "O"], ["2027-1-6", "두부", 2000, "O"]]);
    expect(s.cell(1, "F6")).toBe("=F5+C6-D6");
  });
  it("합계가 다르거나 한 건이라도 잘못되면 아무것도 넣지 않는다", async () => {
    await expect(addEntries(items(), { total: 17000 })).rejects.toThrow("결제 금액 17000원과 다릅니다");
    await expect(addEntries([...items(), make({ category: "없음" })])).rejects.toThrow("없는 범주");
    await expect(addEntries([...items(), make({ date: "2028-01-01" })])).rejects.toThrow("같은 연도");
    expect((await getMonth(2027, 1)).entries).toHaveLength(0);
  });
  it("행이 모자라면 필요한 만큼 늘린다", async () => {
    s.tabs[0].rowCount = 4;
    expect(await addEntries(Array.from({ length: 100 }, () => make()))).toHaveLength(100);
    expect(s.tabs[0].rowCount).toBeGreaterThanOrEqual(102);
  });
});

describe("시트 연동과 열 정의", () => {
  it("열 문자 변환과 머리글 찾기", () => {
    for (const [i, l] of [[0, "A"], [25, "Z"], [26, "AA"], [51, "AZ"], [52, "BA"]] as const) { expect(colLetter(i)).toBe(l); expect(colIndex(l)).toBe(i); }
    expect(detectColumns(["날짜", "적요", " 수입", " 지출", "범주", " 잔고", "구매처", "비고", "카드", " 자동화", "", "지출"])).toEqual(DEFAULT_COLUMNS);
  });
  it("열 순서와 탭 이름이 다른 해의 시트를 읽고 쓴다", async () => {
    const b = await b2026();
    expect(b).toMatchObject({ tabPattern: "{yyyy}-{mm}", headerRow: 1, firstRow: 3, columns: { date: "A", card: "B", description: "C", category: "D", merchant: "E", expense: "F", income: "G", note: null, balance: null, auto: null } });
    await checkBook(b); saveBook(b);
    expect(books().map((x) => x.year)).toEqual([2026, 2027]);
    const o = s.others.get("demo2026")!, before = new Map(o.grids.get(5)!);
    const e = await addEntry(make({ date: "2026-05-05", merchant: "이마트", card: "신한카드" }), { auto: true });
    expect(e).toMatchObject({ id: "2026-5-3", expense: 52000, merchant: "이마트", card: "신한카드", auto: "" });
    const added = [...o.grids.get(5)!].filter(([k]) => !before.has(k));
    expect(Object.fromEntries(added)).toEqual({ A3: 46147, B3: "신한카드", C3: "장보기", D3: "식대", E3: "이마트", F3: 52000 });
    expect((await updateEntry(e.id, e.rev, { type: "income" })).income).toBe(52000);
    expect(o.cell(5, "F3")).toBeUndefined(); expect(o.cell(5, "G3")).toBe(52000);
    await expect(addEntry(make({ date: "2026-05-05", note: "메모" }))).rejects.toThrow("'비고' 열이 없습니다");
    expect((await getMonth(2026, 5)).entries).toHaveLength(1);
  });
  it("2027년 시트도 열을 바꿔 쓸 수 있다", async () => {
    const [b] = books(); saveBook({ ...b, columns: { ...b.columns, merchant: "H", note: "G", balance: null } }, 2027);
    await addEntry(make({ merchant: "이마트", note: "메모" })); await addEntry(make());
    expect(s.cell(1, "H3")).toBe("이마트"); expect(s.cell(1, "G3")).toBe("메모");
  });
  it("잘못된 설정을 거절한다", async () => {
    const [b] = books(), bad = (o: object) => bookSchema.safeParse({ ...b, ...o }).success;
    expect(bad({})).toBe(true); expect(bad({ columns: { ...b.columns, note: "A" } })).toBe(false);
    expect(bad({ columns: { ...b.columns, date: null } })).toBe(false); expect(bad({ firstRow: 2, headerRow: 2 })).toBe(false); expect(bad({ tabPattern: "내역" })).toBe(false);
    await expect(checkBook({ ...b, columns: { ...b.columns, note: "ZZ" } })).rejects.toThrow("ZZ열");
    await expect(checkBook({ ...b, tabPattern: "{mm}달" })).rejects.toThrow("탭이 없습니다");
    expect(() => saveBook(b)).toThrow("이미 있습니다");
  });
  it("모두 해제해도 환경변수 값으로 되살아나지 않고, 깨진 설정 파일이면 멈춘다", () => {
    removeBook(2027); expect(books()).toEqual([]);
    writeFileSync(file, "{"); expect(() => books()).toThrow("설정 파일");
  });
});

describe("지난 내역과 통계", () => {
  it("여러 해의 내역을 최근 순으로, 같은 내용은 한 번만", async () => {
    saveBook(await b2026());
    await addEntry(make({ date: "2026-05-05", description: "주유", category: "차량" }));
    await addEntry(make()); await addEntry(make({ date: "2027-01-09" }));
    expect((await pastEntries()).map((p) => [p.date, p.description, p.amount])).toEqual([["2027-01-09", "장보기", 52000], ["2026-05-05", "주유", 52000]]);
    await addEntry(make({ date: "2027-02-01", amount: 1 }));
    expect(await pastEntries()).toHaveLength(3);
  });
  it("연간 통계가 월별 합계와 맞는다", async () => {
    await addEntry(make({ card: "신한카드" })); await addEntry(make({ date: "2027-03-01", amount: 1000 }));
    await addEntry(make({ date: "2027-03-02", amount: 300, type: "income" }));
    const y = await yearStats(2027);
    expect(y.months[0]).toEqual({ month: 1, income: 0, expense: 52000, count: 1 }); expect(y.months[2]).toEqual({ month: 3, income: 300, expense: 1000, count: 2 });
    expect(y.categories).toEqual([{ name: "식대", months: [52000, 0, 700, 0, 0, 0, 0, 0, 0, 0, 0, 0] }]);
    expect(y.cards[0].months[0]).toBe(52000);
  });
});

describe("시트 편집", () => {
  const one = (e: object | null, r: number, c: number) => ({ r, c, values: [[e]] });
  it("입력하고 되돌린다", async () => {
    const r = await act({ kind: "set", at: { r: 2, c: 3 }, values: [["1,500"]] }, one(null, 2, 3));
    expect(r).toMatchObject({ at: { r: 2, c: 3 }, before: [[null]], after: [[{ numberValue: 1500 }]] });
    await act({ kind: "restore", at: r.at, values: r.before }, { ...r.at, values: r.after });
    expect(s.cell(1, "D3")).toBeUndefined();
  });
  it("보고 있던 값과 다르면 덮어쓰지 않는다", async () => {
    s.grids.get(1)!.set("D3", 99);
    await expect(act({ kind: "set", at: { r: 2, c: 3 }, values: [["1"]] }, one(null, 2, 3))).rejects.toMatchObject({ status: 409 });
    expect(s.cell(1, "D3")).toBe(99);
  });
  it("드롭다운 목록 밖의 값은 거절한다", async () => {
    await expect(act({ kind: "set", at: { r: 2, c: 4 }, values: [["없는범주"]] })).rejects.toThrow("E3에는 목록에 있는 값만");
    await act({ kind: "set", at: { r: 2, c: 4 }, values: [["식대"]] }); expect(s.cell(1, "E3")).toBe("식대");
  });
  it("삭제는 보고 있던 내용 없이는 실행하지 않는다", async () => {
    await expect(act({ kind: "delete", dim: "ROWS", at: 2, count: 1 })).rejects.toThrow("새로고침");
    s.grids.get(1)!.set("B5", "아래"); await act({ kind: "delete", dim: "ROWS", at: 3, count: 1 }, one(null, 3, 1));
    expect(s.cell(1, "B4")).toBe("아래");
  });
  it("표 끝을 넘겨 붙여넣으면 행을 늘린다", async () => {
    await act({ kind: "set", at: { r: 1039, c: 1 }, values: [["a"], ["b"]] });
    expect(s.tabs[0].rowCount).toBe(1041); expect(s.cell(1, "B1041")).toBe("b");
  });
  it("탭을 추가·복제·이름 변경·삭제한다", async () => {
    const { sheetId } = await act({ kind: "duplicateTab", title: "1월 사본" });
    expect((await openSheet(2027, sheetId!, 0, 5)).tab.title).toBe("1월 사본");
    await expect(act({ kind: "addTab", title: "2월" })).rejects.toThrow("이미 있습니다");
    await act({ kind: "renameTab", title: "메모" }, undefined, sheetId); await act({ kind: "deleteTab" }, undefined, sheetId);
    expect(s.tabs).toHaveLength(12);
  });
});
