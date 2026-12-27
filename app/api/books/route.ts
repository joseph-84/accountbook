import { z } from "zod";
import { api, readBody } from "@/lib/http";
import { checkBook } from "@/lib/inspect";
import { clearCaches, exclusive } from "@/lib/ledger";
import { bookSchema, books, removeBook, saveBook } from "@/lib/settings";

const year = z.number().int();
export const GET = (req: Request) => api(req, async () => ({ books: books() }));
/** 저장. 진행 중인 쓰기가 끝난 뒤에 열 정의를 바꾼다. */
export const PUT = (req: Request) => api(req, async () => {
  const { book, replaces } = z.object({ book: bookSchema, replaces: year.optional() }).parse(await readBody(req));
  await checkBook(book);
  await exclusive(async () => { saveBook(book, replaces); clearCaches(); });
  return { books: books() };
});
/** 연결만 끊는다. 구글 시트는 그대로 남는다. */
export const DELETE = (req: Request) => api(req, async () => {
  const b = z.object({ year }).parse(await readBody(req));
  await exclusive(async () => { removeBook(b.year); clearCaches(); });
  return { books: books() };
});
