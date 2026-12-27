import { api } from "@/lib/http";
import { pastEntries } from "@/lib/ledger";

export const GET = (req: Request) => api(req, async () => ({ entries: await pastEntries() }));
