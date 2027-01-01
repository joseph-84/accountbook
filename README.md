# 가계부

구글 시트 가계부를 웹(모바일 포함)과 MCP로 쓰는 앱입니다. DB는 없고 시트가 유일한 원본입니다.

- 내역: 월별 조회·검색·추가·수정·삭제. 적요에서 위·아래 키나 **지난 내역**으로 예전 내용을 불러와 고쳐 쓸 수 있음
- 통계: 월별 수입·지출, 작년 비교, 범주·카드·구매처별 지출, 월별 표
- 시트: 모든 탭의 값·수식·서식·행·열·탭 편집
- 설정: 연도별 시트 연동과 항목별 열 정의
- MCP(`/mcp`): `get_options`, `list_entries`, `month_summary`, `add_entry`, `add_entries`(영수증 품목별 등록), `update_entry`

## 처음 설정하기

`https://book.example.com`은 실제로 쓸 주소로 바꿔 읽으세요.

### 0. 가계부 시트 만들기
[가계부 템플릿](https://docs.google.com/spreadsheets/d/1DgtUjE_kg22iO6uYPTkLDEMaO6DipZwRcKpgUVZrnOM)을 열고 **파일 → 사본 만들기**로 내 드라이브에 복사합니다. 정기지출 표의 금액은 예시이니 내 값으로 바꾸세요.

### 1. Google Cloud
[Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트를 만들고 **Google Sheets API**를 사용 설정합니다.

**시트를 읽고 쓰는 서비스 계정**
1. IAM 및 관리자 → 서비스 계정 → 만들기 (역할은 지정하지 않아도 됩니다)
2. 키 → 키 추가 → JSON을 내려받아 `secrets/service-account.json`으로 저장
3. 복사한 가계부 시트의 **공유**에서 서비스 계정 이메일(`...iam.gserviceaccount.com`)을 **편집자**로 추가

**로그인용 OAuth 클라이언트**
1. OAuth 동의 화면을 **외부**로 만들고, 테스트 상태라면 사용할 구글 계정을 모두 테스트 사용자로 추가
2. 사용자 인증 정보 → OAuth 클라이언트 ID → **웹 애플리케이션**
3. 승인된 리디렉션 URI: `https://book.example.com/api/auth/callback`

### 2. 환경변수
```bash
cp .env.example .env && chmod 600 .env secrets/service-account.json && mkdir -p data
```
`.env`의 빈 값을 채웁니다. `SESSION_SECRET`은 `openssl rand -hex 32`로 만듭니다.

### 3. 실행
`secrets/service-account.json`이 있는 상태에서 실행해야 합니다. 없으면 Docker가 같은 이름의 폴더를 만들어 버립니다.
```bash
docker compose up -d --build
```

### 4. nginx proxy manager
Proxy Host를 추가합니다. Forward: `http` / `accountbook` / `3000`, SSL 인증서 발급, Force SSL 켜기.
MCP가 자체 인증을 쓰므로 Access List(기본 인증)는 걸지 마세요.

### 5. Claude 연결
Claude 설정 → 커넥터 → 맞춤 커넥터 추가 → `https://book.example.com/mcp`. 구글 로그인 후 **연결 허용**을 누릅니다.

## 시트에 쓰는 방식
- 날짜에 해당하는 월 탭에서 **설정에 지정한 열**에만 기록합니다. 새 내역은 마지막 내역의 다음 행에 들어갑니다.
- 잔고는 비어 있는 칸에만 기존과 같은 수식을 채웁니다. 이미 있는 수식은 바꾸지 않습니다.
- MCP로 넣은 내역은 자동화 열에 `O`를 남깁니다. 웹에서 넣으면 비워 둡니다.
- 내역 화면과 MCP는 오른쪽 총계·정기지출 표에 쓰지 않습니다. 시트 화면에서는 직접 고칠 수 있습니다.
- 삭제하면 행을 없애지 않고 내역 칸만 비웁니다. 오른쪽 표가 같은 행을 쓰기 때문입니다.
- 앱에서 불러온 뒤 시트에서 바뀐 내역은 수정·삭제를 거절합니다. 새로고침 후 다시 하면 됩니다.
- 범주와 카드 목록은 시트의 내역 첫 행 드롭다운에서 읽습니다. 바꾸면 5분 안에 반영됩니다.

## 다른 해 시트 연동과 열 정의
1. 새 시트를 서비스 계정에 **편집자**로 공유합니다. 주소는 설정 화면에 나옵니다.
2. 웹의 **설정 → 시트 연동**에 연도와 시트 주소를 넣습니다. 머리글로 열을 자동으로 찾고, 다르면 직접 고릅니다.

한 연도에 시트 하나이고, 월마다 탭이 하나씩 있어야 합니다. 설정은 `data/settings.json`에 저장되므로 이 파일을 백업하세요. 한 번 저장한 뒤에는 `.env`의 `LEDGER_BOOKS`를 쓰지 않습니다.

## 가계부를 하나 더 띄우기
공동 가계부와 개인 가계부처럼 쓰는 사람과 시트가 다르면 같은 이미지를 설정만 바꿔 컨테이너로 하나 더 띄웁니다. 로그인, 허용 계정, 시트 연동이 서로 섞이지 않습니다.

1. 설정 파일을 만듭니다.
   ```bash
   cp .env.example .env.personal && chmod 600 .env.personal && mkdir -p data-personal
   ```
2. `.env.personal`에 새 주소(`APP_URL`)와 허용 계정을 적습니다. `SESSION_SECRET`은 **새로 만들어야** 합니다. 구글 OAuth 클라이언트는 같은 것을 써도 되고, 승인된 리디렉션 URI에 `https://새주소/api/auth/callback`을 추가합니다.
3. 실행합니다. 이미지는 `docker compose build`로 만든 것을 같이 씁니다. 앱을 새로 빌드했을 때도 이 명령을 다시 실행해야 반영됩니다.
   ```bash
   docker compose -f docker-compose.personal.yml up -d
   ```
4. nginx proxy manager에 새 주소를 추가합니다. Forward: `http` / `accountbook-personal` / `3000`
5. 시트를 서비스 계정에 **편집자**로 공유하고, 새 주소의 **설정**에서 연동합니다. Claude 커넥터도 `https://새주소/mcp`로 하나 더 추가합니다.

서비스 계정을 같이 쓰면, 한쪽 앱의 사용자가 다른 쪽 시트의 주소를 알 때 설정 화면에서 연동할 수 있습니다. 완전히 분리하려면 서비스 계정도 따로 만드세요.

## 접근 해제
- 특정 계정: `ALLOWED_EMAILS`에서 지우고 `docker compose up -d`. 웹과 MCP가 모두 막힙니다.
- 전체: `SESSION_SECRET`을 바꾸고 다시 실행합니다.

## 개발
```bash
npm run demo
```
가짜 시트와 자동 로그인으로 `http://localhost:3420`에서 실행합니다. 실제 시트는 건드리지 않으며, 운영 빌드에서는 켜지지 않습니다.
검사: `npm test`, `npm run typecheck`
