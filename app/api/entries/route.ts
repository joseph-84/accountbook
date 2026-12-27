import { z } from "zod";
import { api, readBody } from "@/lib/http";
import { addEntry, deleteEntry, fieldsOf, getMonth, idSchema, newEntrySchema, options, patchSchema, updateEntry } from "@/lib/ledger";

const period = z.object({ year: z.coerce.number().int(), month: z.coerce.number().int().min(1).max(12) });
const target = z.object({ id: idSchema, rev: z.string().max(64) });

export const GET = (req: Request) => api(req, async () => {
  const { year, month } = period.parse(Object.fromEntries(new URL(req.url).searchParams));
  const [data, opts] = await Promise.all([getMonth(year, month), options(year, month)]);
  return { ...data, options: opts, fields: fieldsOf(year) };
});
export const POST = (req: Request) => api(req, async () => addEntry(newEntrySchema.parse(await readBody(req))));
export const PATCH = (req: Request) => api(req, async () => {
  const { id, rev, patch } = target.extend({ patch: patchSchema }).parse(await readBody(req));
  return updateEntry(id, rev, patch);
});
export const DELETE = (req: Request) => api(req, async () => {
  const { id, rev } = target.parse(await readBody(req));
  await deleteEntry(id, rev);
  return { ok: true };
});
