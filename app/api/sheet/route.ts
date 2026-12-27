import { z } from "zod";
import { openSheet, runAction, sheetActionSchema } from "@/lib/grid";
import { api, readBody } from "@/lib/http";

const query = z.object({
  year: z.coerce.number().int(), sheetId: z.coerce.number().int().optional(),
  from: z.coerce.number().int().min(0).default(0), rows: z.coerce.number().int().min(1).max(1000).default(150),
});
export const GET = (req: Request) => api(req, async () => {
  const q = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return openSheet(q.year, q.sheetId ?? null, q.from, q.rows);
});
export const POST = (req: Request) => api(req, async () => runAction(sheetActionSchema.parse(await readBody(req))));
