/** 환경변수는 빌드 시점이 아니라 실제로 쓰일 때 읽는다. */
export function env(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`환경변수 ${name}이(가) 설정되지 않았습니다.`);
  return v;
}

/** 로컬 확인용 가짜 시트 + 자동 로그인. 운영 빌드에서는 절대 켜지지 않는다. */
export const isDemo = () => process.env.DEMO_MODE === "1" && process.env.NODE_ENV !== "production";
export const DEMO_EMAIL = "demo@example.com";

export const appUrl = () => (isDemo() ? process.env.APP_URL || "http://localhost:3420" : env("APP_URL")).replace(/\/+$/, "");

export function secret(): Uint8Array {
  const s = isDemo() ? "demo-secret-demo-secret-demo-secret" : env("SESSION_SECRET");
  if (s.length < 32) throw new Error("SESSION_SECRET은 32자 이상이어야 합니다.");
  return new TextEncoder().encode(s);
}

const list = (s?: string) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export function isAllowed(email: string): boolean {
  const allowed = isDemo() ? [DEMO_EMAIL] : list(process.env.ALLOWED_EMAILS);
  return allowed.some((a) => a.toLowerCase() === email.toLowerCase());
}

/** LEDGER_BOOKS="2027:시트ID,2028:시트ID". 웹에서 시트 설정을 저장하기 전까지의 초기값 */
export function envBooks(): [number, string][] {
  if (isDemo()) return [[2027, "demo"]];
  return list(process.env.LEDGER_BOOKS).map((item) => {
    const m = /^(\d{4}):([\w-]+)$/.exec(item);
    if (!m) throw new Error(`LEDGER_BOOKS 형식이 잘못되었습니다: ${item}`);
    return [Number(m[1]), m[2]];
  });
}
export const settingsFile = () => process.env.SETTINGS_FILE || (isDemo() ? ".next/demo-settings.json" : "data/settings.json");

/** 비고 칸에 자주 넣는 값. 비고가 정확히 일치하는 내역을 따로 합산한다. */
export const notePresets = () => (isDemo() ? ["배우자"] : list(process.env.NOTE_PRESETS));

export const mcpRedirectHosts = () => {
  const hosts = list(process.env.MCP_REDIRECT_HOSTS);
  return hosts.length ? hosts : ["claude.ai", "claude.com", "localhost", "127.0.0.1"];
};

export const todayKST = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
