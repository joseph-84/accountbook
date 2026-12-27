export const won = (n: number) => n.toLocaleString("ko-KR");
export const pad = (n: number) => String(n).padStart(2, "0");

export async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error("연결할 수 없습니다. 네트워크를 확인하세요."); }
  if (res.status === 401) { location.reload(); throw new Error("다시 로그인하세요."); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "처리하지 못했습니다.");
  return j;
}
