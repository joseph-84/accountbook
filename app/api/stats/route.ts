import { z } from "zod";
import { api } from "@/lib/http";
import { yearStats } from "@/lib/stats";

export const GET = (req: Request) => api(req, async () =>
  yearStats(z.coerce.number().int().parse(new URL(req.url).searchParams.get("year"))));
