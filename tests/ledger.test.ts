import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSheets } from "@/lib/fake-sheets";
import { addEntry, clearCaches, deleteEntry, fromSerial, getMonth, newEntrySchema, toSerial, updateEntry } from "@/lib/ledger";
import { setSheets } from "@/lib/sheets";

let s: FakeSheets;
beforeEach(() => {
  vi.stubEnv("LEDGER_BOOKS", "2027:abc"); vi.stubEnv("NOTE_PRESETS", "배우자");
  vi.stubEnv("SETTINGS_FILE", join(mkdtempSync(join(tmpdir(), "ab-")), "settings.json")); clearCaches();
  setSheets((s = new FakeSheets()));
});
const make = (o: object = {}) => newEntrySchema.parse({ date: "2027-11-03", type: "expense", amount: 52000, description: "장보기", category: "식대", ...o });

describe("ledger", () => {
  it("날짜 일련번호 변환", () => {
    expect(toSerial("1900-01-01")).toBe(2);
    expect(toSerial("2027-01-01")).toBe(46388);
    expect(fromSerial(46388)).toBe("2027-01-01");
  });
  it("첫 내역은 3행에 쓰고 기존 수식은 그대로 둔다", async () => {
    const e = await addEntry(make({ merchant: "이마트", card: "신한카드" }));
    expect(e).toMatchObject({ id: "2027-11-3", date: "2027-11-03", expense: 52000, income: 0, merchant: "이마트", card: "신한카드" });
    expect(s.cell(11, "F3")).toBe("=C3"); expect(s.cell(11, "D2")).toBe("=SUM(D3:D64870)");
    expect(s.cell(11, "C3")).toBeUndefined();
  });
  it("잔고 수식을 이어서 채운다", async () => {
    await addEntry(make({ type: "income", amount: 100000, category: "" }));
    await addEntry(make()); await addEntry(make({ amount: 1000 }));
    expect(s.cell(11, "F4")).toBe("=F3+C4-D4"); expect(s.cell(11, "F5")).toBe("=F4+C5-D5");
    const [row] = await s.read("", "'11월'!F5:F5", "UNFORMATTED_VALUE");
    expect(row[0]).toBe(47000);
    expect((await getMonth(2027, 11)).totals).toEqual({ income: 100000, expense: 53000, balance: 47000 });
  });
  it("동시에 추가해도 서로 덮어쓰지 않는다", async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => addEntry(make({ amount: i + 1 }))));
    const m = await getMonth(2027, 11);
    expect(m.entries).toHaveLength(8); expect(m.totals.expense).toBe(36);
  });
  it("수식처럼 보이는 글자도 글자로 저장한다", async () => {
    const spy = vi.spyOn(s, "write");
    await addEntry(make({ description: '=IMPORTXML("http://x")' }));
    expect(JSON.stringify(spy.mock.calls[0][1])).toContain('"stringValue":"=IMPORTXML');
  });
  it("행이 모자라면 늘린다", async () => {
    setSheets((s = new FakeSheets(4)));
    for (let i = 0; i < 3; i++) await addEntry(make());
    expect(s.tabs[10].rowCount).toBe(104);
  });
  it("자동화 칸만 채워진 행은 덮어쓰지 않는다", async () => {
    s.grids.get(11)!.set("J3", "x");
    expect((await addEntry(make())).id).toBe("2027-11-4");
  });
  it("삭제하면 내역 칸만 비우고 다른 행은 밀리지 않는다", async () => {
    const a = await addEntry(make()); await addEntry(make({ amount: 7 }));
    await deleteEntry(a.id, a.rev);
    const m = await getMonth(2027, 11);
    expect(m.entries.map((e) => e.id)).toEqual(["2027-11-4"]); expect(s.cell(11, "F3")).toBe("=C3");
  });
  it("그 사이 바뀐 내역은 수정·삭제하지 않는다", async () => {
    const a = await addEntry(make());
    s.grids.get(11)!.set("D3", 99);
    await expect(updateEntry(a.id, a.rev, { amount: 1 })).rejects.toMatchObject({ status: 409 });
    await expect(deleteEntry(a.id, a.rev)).rejects.toMatchObject({ status: 409 });
    expect(s.cell(11, "D3")).toBe(99);
  });
  it("바꾼 칸만 써서 금액 수식을 보존한다", async () => {
    await addEntry(make()); s.grids.get(11)!.set("D3", "=1000+2000");
    const [e] = (await getMonth(2027, 11)).entries;
    expect(e.expense).toBe(3000);
    await updateEntry(e.id, e.rev, { note: "메모", amount: 3000 });
    expect(s.cell(11, "D3")).toBe("=1000+2000"); expect(s.cell(11, "H3")).toBe("메모");
  });
  it("지출을 수입으로 바꾼다", async () => {
    const a = await addEntry(make());
    expect(await updateEntry(a.id, a.rev, { type: "income" })).toMatchObject({ income: 52000, expense: 0 });
  });
  it("날짜의 달이 바뀌면 탭을 옮긴다", async () => {
    const a = await addEntry(make({ note: "배우자" }));
    expect(await updateEntry(a.id, a.rev, { date: "2027-12-01" })).toMatchObject({ id: "2027-12-3", expense: 52000, note: "배우자", date: "2027-12-01" });
    expect((await getMonth(2027, 11)).entries).toHaveLength(0);
    expect((await getMonth(2027, 12)).byNote).toEqual([{ name: "배우자", expense: 52000, income: 0 }]);
  });
  it("잘못된 입력을 거절한다", async () => {
    await expect(addEntry(make({ category: "없음" }))).rejects.toThrow("없는 범주");
    await expect(addEntry(make({ category: "" }))).rejects.toThrow("범주가 필요");
    await expect(addEntry(make({ card: "국민카드" }))).rejects.toThrow("없는 카드");
    await expect(addEntry(make({ date: "2026-12-27" }))).rejects.toThrow("2026년");
    expect(() => make({ date: "2027-02-30" })).toThrow(); expect(() => make({ amount: 0 })).toThrow();
    expect((await getMonth(2027, 11)).entries).toHaveLength(0);
  });
});
