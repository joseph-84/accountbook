import { api, readBody } from "@/lib/http";
import { inspect, inspectSchema } from "@/lib/inspect";

export const POST = (req: Request) => api(req, async () => inspect(inspectSchema.parse(await readBody(req))));
