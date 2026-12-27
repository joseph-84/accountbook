import { notePresets } from "./config";
import { getYear } from "./ledger";

export type Series = { name: string; months: number[] };
export type YearStats = {
  year: number; months: { month: number; income: number; expense: number; count: number }[];
  categories: Series[]; cards: Series[]; merchants: Series[]; notes: Series[];
};

/** 범주는 시트의 '총계' 표와 같은 기준(지출 - 수입)이다. 나머지는 지출만 더한다. */
export async function yearStats(year: number): Promise<YearStats> {
  const data = await getYear(year);
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, income: 0, expense: 0, count: 0 }));
  const maps = { categories: new Map<string, number[]>(), cards: new Map<string, number[]>(), merchants: new Map<string, number[]>(), notes: new Map<string, number[]>() };
  const add = (m: Map<string, number[]>, name: string, i: number, v: number) => {
    if (!m.has(name)) m.set(name, Array(12).fill(0));
    m.get(name)![i] += v;
  };
  const presets = notePresets();
  for (const { month, entries } of data)
    for (const e of entries) {
      const i = month - 1;
      months[i].income += e.income; months[i].expense += e.expense; months[i].count++;
      if (e.category) add(maps.categories, e.category, i, e.expense - e.income);
      else if (e.expense) add(maps.categories, "미분류", i, e.expense);
      if (e.card && e.expense) add(maps.cards, e.card, i, e.expense);
      if (e.merchant && e.expense) add(maps.merchants, e.merchant, i, e.expense);
      if (presets.includes(e.note) && e.expense) add(maps.notes, e.note, i, e.expense);
    }
  const list = (m: Map<string, number[]>): Series[] => {
    const sum = (s: Series) => s.months.reduce((a, b) => a + b, 0);
    return [...m].map(([name, months]) => ({ name, months })).sort((a, b) => sum(b) - sum(a));
  };
  return { year, months, categories: list(maps.categories), cards: list(maps.cards), merchants: list(maps.merchants), notes: list(maps.notes) };
}
