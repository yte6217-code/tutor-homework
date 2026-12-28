# 🚀 과외 숙제 관리 PWA — 초보자용 배포 가이드

> 이 앱은 **한 번 배포하면** 선생님·학생 3명·학부모가 각자 폰에서 초대 코드로 입장해
> 주간 숙제 계획, 사진/영상 인증, **웹 푸시 알림**까지 실제로 쓸 수 있어요.
> 카톡 공유는 없고, 알림은 **웹 푸시 1가지**로만 보내요.
> 서버 하나(Node.js + SQLite 또는 Supabase PostgreSQL · Storage)에 DB·사진 저장·푸시·마감 체크 스케줄러가 모두 들어 있어요.
> Supabase 환경변수 4개(`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`)를 넣으면
> Render 무료 플랜에서 재배포·재시작해도 **학생·숙제·인증 사진/영상·알림·세션·푸시 구독이 영구 보존**돼요.

---

## 0. 먼저 알아 두면 좋은 것 (2분)

| 구분 | 코드 / 값 | 비고 |
|---|---|---|
| 선생님 코드 | `T-2027` (기본값) | **배포할 때 꼭 바꾸세요!** (`TEACHER_CODE` 환경변수) |
| 민서 | 학생 `MS-4821` · 학부모 `P-MS-4821` | 선생님 화면에서 이름 수정·코드 재발급 가능 |
| 지우 | 학생 `JW-7315` · 학부모 `P-JW-7315` | 〃 |
| 도윤 | 학생 `DY-2094` · 학부모 `P-DY-2094` | 〃 |

- 회원가입이 없어요. **받은 코드 하나로 입장하면 그 역할의 화면만** 열려요.
  (학생 = 본인 화면만 · 학부모 = 본인 자녀 보기 전용 · 선생님 = 전체 관리)
- 숙제 항목 10개(영단어 50개, 독해 2지문 …)는 처음에 **기본 목록으로 들어 있어요.** 선생님 화면의 `출제 · 확인`에서 지우거나 새로 낼 수 있어요.
- 무료 서버는 **0원으로 시작**할 수 있어요. Render 무료 플랜의 서버 저장 공간은 임시라서 재배포하면 사라지지만,
  **Supabase 무료 프로젝트(PostgreSQL + Storage)** 를 연결하면 데이터가 영구 보존돼요 → [6. 데이터 보존](#6-데이터-보존--백업-중요)을 꼭 읽어 주세요.

---

## 1단계. 내 컴퓨터에서 먼저 켜 보기 (10분)

### 1-1. Node.js 설치
[nodejs.org](https://nodejs.org) 에서 **LTS 버전(20 이상, 22 권장)** 을 내려받아 설치하세요. (Next → Next → Install)

### 1-2. 앱 실행
터미널(Windows: PowerShell / Mac: 터미널)을 열고 `tutor-homework-pwa` 폴더로 이동한 뒤:

```bash
npm install
npm start
```

처음 실행하면 이런 로그가 나와요:

```
[db] 첫 실행: 학생 3명과 기본 숙제 목록을 만들었어요.
[push] VAPID 키가 없어 새로 만들었어요. ...
[server] 과외 숙제 관리 PWA 실행 중 → http://localhost:3000
```

브라우저에서 **http://localhost:3000** 을 열고 선생님 코드 `T-2027` 로 입장해 보세요.
학생 코드 `MS-4821`, 학부모 코드 `P-MS-4821` 로도 각각 들어가 화면이 따로 열리는지 확인할 수 있어요.

> 💡 폰에서 `http://컴퓨터IP:3000` 으로 접속하면 같은 Wi-Fi 안에서 화면은 볼 수 있지만,
> **웹 푸시·홈 화면 설치는 HTTPS에서만 동작**해요. 폰 알림 테스트는 3단계(배포) 후에 배포 주소로 하세요.

### 1-3. (선택) 웹 푸시 키 만들기
```bash
npm run vapid
```
아래처럼 두 줄이 나와요. 이 두 값을 3단계의 환경변수에 넣습니다.

```
Public Key:
BEl...
Private Key:
...
```

> 키를 직접 넣지 않아도 서버가 첫 실행 때 자동으로 만들어 DB에 저장해요.
> 하지만 **무료 서버는 재배포 때 저장소가 비워질 수 있어서**, 키를 환경변수로 고정해 두는 게 안전해요.
> (키가 바뀌면 폰의 기존 알림 구독이 무효가 되어, 각 폰에서 `[알림 끄기] → [알림 켜기]` 를 다시 해야 해요.)

### 1-4. (선택) 내 컴퓨터에서 자동 테스트 돌려 보기
```bash
npm test        # API 137개 항목 자동 점검 (서버를 따로 띄워서 확인)
```

---

## 2단계. 코드를 인터넷(GitHub)에 올리기 (10분)

1. [github.com](https://github.com) 에서 무료 계정을 만드세요.
2. 오른쪽 위 **+ → New repository** → 이름 `tutor-homework-pwa` → **Private** 선택 → **Create repository**.
3. **GitHub Desktop**([desktop.github.com](https://desktop.github.com)) 을 설치하면 명령어 없이 올릴 수 있어요.
   - `File → Add local repository` → `tutor-homework-pwa` 폴더 선택 → `Publish repository` ( Keep this code private 체크 ).
   - 또는 명령어로:
     ```bash
     git init
     git add .
     git commit -m "과외 숙제 관리 PWA"
     git branch -M main
     git remote add origin https://github.com/내아이디/tutor-homework-pwa.git
     git push -u origin main
     ```
   - `.gitignore` 덕분에 `node_modules`, `.env`, `data/`(개인 데이터)는 올라가지 않아요.

---

## 3단계. Render에 배포하기 (가장 쉬운 0원 경로, 15분)

[Render](https://render.com) 는 코드를 올리면 서버를 24시간 대신 띄워 주는 무료 호스팅이에요.

### 방법 A — 자동 설정(Blueprint) ⭐ 추천
1. [dashboard.render.com](https://dashboard.render.com) 에서 GitHub 계정으로 가입/로그인.
2. **New → Blueprint** → 위에서 만든 저장소 `tutor-homework-pwa` 연결 → **Connect**.
3. `render.yaml` 을 자동으로 읽어요. 화면에 나오는 환경변수 칸을 채웁니다:

| Key | 넣을 값 |
|---|---|
| `TEACHER_CODE` | **본인만 아는 선생님 코드** (예: `T-7391` 처럼 직접 정하기) |
| `VAPID_PUBLIC_KEY` | 1-3에서 만든 Public Key |
| `VAPID_PRIVATE_KEY` | 1-3에서 만든 Private Key |
| `VAPID_SUBJECT` | `mailto:본인메일@example.com` |
| `DATABASE_URL` | Supabase PostgreSQL 연결 문자열 (6-1 참고) |
| `SUPABASE_URL` | Supabase 프로젝트 URL (`https://xxxxx.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role 키 (서버 전용 비밀키) |
| `SUPABASE_STORAGE_BUCKET` | `tutor-uploads` (기본값 그대로 두면 됨) |

> Supabase 값 4개를 아직 모르겠으면 비워 두고 먼저 배포해도 돼요. 없으면 예전처럼 로컬 SQLite·로컬 디스크로 동작하고,
> 나중에 Render → Environment 에서 값을 추가하면 다음 재배포부터 Supabase 로 바뀝니다. (단, 그 전에 로컬 저장소에 쌓인 데이터는 자동 이전되지 않아요 — 처음부터 Supabase 를 연결하는 걸 추천!)

4. **Apply / Deploy** → 3~5분 뒤 `https://tutor-homework-pwa-xxxx.onrender.com` 주소가 생겨요.

### 방법 B — 손으로 웹 서비스 만들기
1. **New → Web Service** → 저장소 연결.
2. 설정:
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
   - Health Check Path: `/api/health`
3. **Environment Variables** 에 위 표의 8개(선생님·VAPID 4개 + Supabase 4개) + `NODE_VERSION=22.12.0`, `CHECK_INTERVAL_MS=60000` 추가.
4. **Create Web Service**.

### 배포 확인
- 주소 뒤에 `/api/health` 를 붙여 열어 `{"ok":true,...}` 가 보이면 성공!
- 응답의 `db.engine` 이 `postgres`, `storage.engine` 이 `supabase` 면 Supabase 영구 저장소가 연결된 거예요.
  (`sqlite` / `local` 이면 Supabase 환경변수가 아직 안 들어간 상태)
- 첫 접속은 무료 서버가 잠들어 있다 깨어나는 데 **30~60초** 걸릴 수 있어요. (두 번째부터는 빨라요)

### ⚠️ 무료 플랜의 두 가지 특징 (꼭 읽어 주세요)
1. **15분 동안 아무도 접속하지 않으면 서버가 잠들어요.** 그동안은 마감 알림 스케줄러도 멈춰 있다가, 다음 접속 때 함께 깨어나요.
   → 무료로 항상 깨어 있게 하려면 [UptimeRobot](https://uptimerobot.com) 같은 무료 감시 서비스를 써서 `https://내주소/api/health` 를 **5분마다** 찔러 주세요(HTTP 모니터, 무료 50개). 잠들지 않으면 마감 알림도 제때 가고, Supabase 무료 프로젝트가 7일 동안 요청이 없어 잠시 멈추는 것도 함께 막아 줘요.
2. **Render 무료 플랜의 로컬 저장 공간은 임시**라서, Supabase 를 연결하지 않으면 재배포·재시작 때 DB·업로드 사진이 비워질 수 있어요. → 아래 [6. 데이터 보존](#6-데이터-보존--백업-중요)에서 Supabase 연결만 해 두면 무료로 영구 보존돼요.

---

## 4단계. 첫 입장 & 학생·학부모에게 코드 전하기 (5분)

1. 배포 주소를 폰이나 PC 브라우저에서 열고 **선생님 코드** 로 입장.
2. `오늘 현황판` 에 학생 3명 카드가 보여요. 카드 아래 **초대 코드** 두 개를 탭하면 복사돼요.
   - `학생용 코드` (예: `MS-4821`) → 학생에게
   - `학부모용 코드` (예: `P-MS-4821`) → 학부모님께
   - 이름을 바꾸려면 이름 옆 ✏️, 코드를 바꾸려면 `코드 재발급`. (학생은 학년 없이 **이름만** 표시돼요)
   - **새 학생을 추가하려면** `+ 학생 추가` → 이름만 입력 → `[코드 발급]` → 학생용(`ST-####`)·학부모용(`P-ST-####`) 코드가 바로 나오고 각각 `[복사]` 버튼으로 복사해요.
3. `출제 · 확인` 탭에서 이번 주 숙제를 확인/추가/삭제하세요.
4. 학생에게는 “**코드로 입장 → 홈 화면에 추가 → 알림 켜기**” 세 가지를 알려 주세요.

---

## 5단계. 폰 ‘홈 화면에 추가’ & 알림 허용 (아이폰 · 안드로이드)

> 웹 푸시는 **HTTPS 주소**(Render가 준 `https://...`)에서만 동작해요. 주소를 먼저 홈 화면에 추가해 둔 뒤, **홈 화면의 앱 아이콘으로 열어서** 알림을 켜 주세요.

### 🤖 안드로이드 (Chrome)
1. Chrome에서 배포 주소를 엽니다.
2. 오른쪽 위 **⋮ 메뉴 → 앱 설치** (또는 **홈 화면에 추가**). 앱 화면 위쪽에 뜨는 **설치** 배너를 눌러도 돼요.
3. 홈 화면의 **과외 숙제** 아이콘으로 앱을 엽니다.
4. 오른쪽 위 **`알림 켜기`** 배지를 탭 → 브라우저가 묻는 **알림 허용** → `알림 켜짐`(초록)이 되면 끝!
5. `알림 켜짐` 배지를 다시 탭 → **`알림 테스트 보내기`** 로 확인하세요.

### 🍎 아이폰 (Safari · iOS 16.4 이상)
1. **반드시 Safari** 에서 배포 주소를 엽니다. (크롬·카톡 인앱 브라우저에서는 안 돼요)
2. 아래 **공유 버튼(□↑)** → **홈 화면에 추가** → 오른쪽 위 **추가**.
3. 홈 화면의 **과외 숙제** 아이콘으로 앱을 엽니다. (Safari 탭 안에서는 푸시가 오지 않아요)
4. 오른쪽 위 **`알림 켜기`** 탭 → **허용** → `알림 켜짐`(초록) 확인.
5. 다시 탭 → **`알림 테스트 보내기`**.
   - 아이폰에서는 앱 상단에 “홈 화면에 추가 안내” 배너가 자동으로 떠요.
   - 설정 → 알림 → 과외 숙제 에서도 알림이 켜져 있는지 확인할 수 있어요.

### 알림이 안 오면 체크리스트
- [ ] 상단 배지가 **`알림 켜짐`(초록)** 인가요? (`알림 켜기`(주황)이면 아직 구독 전)
- [ ] `알림 테스트 보내기` 결과가 “테스트 알림을 보냈어요”인가요?
- [ ] 폰의 **집중 모드/방해 금지**가 켜져 있지 않나요? (설정 → 알림 → 과외 숙제 허용)
- [ ] iPhone이면 **홈 화면의 앱**으로 열었나요? (Safari 탭 안에서는 안 됨)
- [ ] 서버를 재배포해서 VAPID 키가 바뀌지 않았나요? → `알림 켜짐`을 눌러 **알림 끄기 → 다시 알림 켜기**.
- [ ] 무료 서버가 잠들어 있지 않나요? → 첫 접속이 30~60초 걸리면 잠들었다 깨어난 것. UptimeRobot으로 깨워 두세요.

### 어떤 알림이 오나요?
| 언제 | 누구에게 | 내용 |
|---|---|---|
| 학생이 주간 계획을 보낼 때 | 선생님 | `[이름] 학생이 이번 주 숙제 계획을 세웠어요 (총 N건)` |
| 학생이 인증을 보낼 때 | 선생님 | `[이름] 학생이 [항목] 인증을 보냈어요.` |
| 마감 시간이 지났는데 미제출일 때 (1분마다 확인, 하루 1번) | 학생 | `오늘 해야 할 숙제가 마무리되지 않았어요.` |
| 〃 | 선생님 | `[이름] 학생이 오늘 해야 할 숙제를 하지 않았어요.` |
| 선생님이 `숙제 권고 보내기` (기본/간단/수험생) | 학생 | 선택한 말투의 문장 |
| 선생님이 인증을 확인할 때 | 학생 | `쌤이 [항목] 인증을 확인했어요. “한 줄 피드백”` |

---

## 6. 데이터 보존 & 백업 (중요)

이 앱은 환경변수에 따라 두 가지 저장 방식을 자동으로 골라요.

| 환경변수 | 없을 때 (로컬 모드) | 있을 때 (영구 저장 모드) |
|---|---|---|
| `DATABASE_URL` | `data/app.db` SQLite 파일 | **Supabase PostgreSQL** (학생·숙제·인증기록·알림·세션·푸시 구독) |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | `data/uploads/` 로컬 폴더 | **Supabase Storage 비공개 버킷** (사진·영상·썸네일) |

### 6-1. Supabase 무료 프로젝트 연결하기 (재배포해도 데이터 유지) ⭐
1. [supabase.com](https://supabase.com) 에서 무료로 가입 → **New project** → 이름(예: `tutor-homework`)·DB 비밀번호·리전(한국과 가까운 `Northeast Asia (Seoul)` 등)을 고르고 생성해요. (1~2분 걸려요)
2. 프로젝트가 열리면 **Connect** 버튼(또는 상단 **Connect**) → **Session pooler** 탭(또는 **Direct** 탭)에서 연결 문자열을 복사해요.
   - `postgresql://postgres.xxxxx:비밀번호@aws-0-....pooler.supabase.com:5432/postgres` 같은 모양이에요. `<비밀번호>` 부분에 1단계에서 정한 DB 비밀번호를 넣으세요.
   - 이 값을 Render 의 `DATABASE_URL` 에 넣습니다. (원격 주소라 SSL 은 서버가 자동으로 적용해요. Supabase 무료 프로젝트는 7일 동안 요청이 없으면 잠시 멈추는데, UptimeRobot 이 `/api/health` 를 계속 호출하면 방지돼요 — `/api/health` 가 가벼운 `SELECT 1` 로 DB 를 깨워 둡니다.)
3. **Project Settings → API** 에서 두 값을 복사해요.
   - **Project URL** → Render 의 `SUPABASE_URL`
   - **service_role** 키(비밀 키, `anon` 키 아님!) → Render 의 `SUPABASE_SERVICE_ROLE_KEY`
   - ⚠️ `service_role` 키는 서버 전용 비밀키예요. 절대 Git·채팅·화면 공유에 올리지 마세요.
4. **Storage** 메뉴로 가면 버킷이 아직 없어도 괜찮아요. 서버가 시작할 때 `SUPABASE_STORAGE_BUCKET`(기본 `tutor-uploads`) 버킷이 있는지 확인하고, 없으면 **비공개(private)** 버킷으로 자동 생성해요. (생성 권한 문제 등으로 실패해도 서버는 계속 켜지고 `/api/health` 에 `storage.bucketReady:false` 로만 표시돼요 — 그때 Supabase Storage → New bucket 에서 `tutor-uploads` 를 **Public 은 끈 채** 직접 만들어 주세요.)
5. Render → Environment 에 4개(`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=tutor-uploads`)를 넣고 저장(재배포)해요.
6. 배포 후 `https://내주소/api/health` 를 열어 확인:
   ```json
   { "ok": true, "db": { "ok": true, "engine": "postgres" }, "storage": { "engine": "supabase", "bucket": "tutor-uploads", "bucketReady": true }, "push": { "configured": true, ... } }
   ```
   - `db.engine` 이 `postgres`, `storage.engine` 이 `supabase` 면 성공! 첫 실행 때 기존과 같은 기본 학생 3명·기본 숙제 10개가 자동으로 만들어져요.
   - 이제 Render 에서 재배포·재시작을 해도 학생·숙제·인증 사진/영상·알림·세션·푸시 구독이 그대로 남아 있어요.

### 6-2. Supabase 없이 0원으로 써 보기
- Render 무료 플랜은 로컬 저장소가 임시라서, 재배포·재시작 때 데이터가 비워질 수 있어요.
- 가볍게 써 보는 단계라면 무료로 충분해요. 학생 폰 앨범의 원본 사진은 남아 있고 재업로드도 간단해요.
- Render 유료 디스크를 쓰는 방법도 있어요: Instance Type 을 Starter(유료, 2026년 기준 월 $7 안팎 — 요금은 바뀔 수 있어요)로 바꾸고 **Disks → Add Disk** (Name `data`, Mount Path `/var/data`, 1 GB) → 환경변수 `DATA_DIR=/var/data`. Supabase 없이도 이렇게 영구 보존할 수 있어요.

### 6-3. 백업 (가끔)
- **Supabase 사용 시**: Supabase 대시보드 → **Storage** 에서 버킷 안 파일을 내려받고, **Table Editor** 나 SQL Editor(`SELECT * FROM students;` 등)로 데이터를 확인·보내기 할 수 있어요. 무료 플랜은 자동 백업이 제한적이라 중요한 주간 전에는 한 번씩 내려받아 두는 걸 추천해요.
- **로컬 모드 사용 시**: Render 대시보드 → 서비스 → **Shell** (또는 Files) 에서 `data/app.db*` 와 `data/uploads/` 를 내려받아 두면 돼요. 복원할 때는 같은 경로에 다시 넣고 재배포하면 끝.

---

## 7. 운영 팁

- **선생님 코드 바꾸기**: Render → Environment → `TEACHER_CODE` 수정 → 저장(재배포).
- **학생 추가**: 선생님 화면 `오늘 현황판` → `+ 학생 추가` → 이름만 입력(1~15자 · 공백 불가) → `[코드 발급]`. 학생용(`ST-####`)·학부모용(`P-ST-####`) 코드가 자동으로 발급되고, 결과 시트에서 각각 복사할 수 있어요. 새 코드로 바로 학생·학부모 입장이 돼요.
- **학생 이름·코드 바꾸기**: 선생님 화면 `오늘 현황판` → 학생 카드의 ✏️(이름) / `코드 재발급`.
  - 재발급하면 **예전 코드는 바로 못 쓰게** 돼요. 새 코드를 학생·학부모에게 다시 알려 주세요.
  - 이미 로그인한 기기는 로그아웃 전까지 그대로 쓸 수 있어요.
- **마감 시간**: 학생이 `숙제 나누기` 에서 날짜별로 정해요. (기본값: 민서 오후 9:00 · 지우 오후 8:00 · 도윤 오후 7:00)
- **미제출 알림**은 “그날 계획한 숙제가 있는데 마감 시간이 지났고 아직 다 인증하지 않은” 학생에게 **하루 한 번** 가요. 숙제를 다 인증하면 화면의 미제출 배너는 자동으로 내려가요.
- **업로드 용량**: 사진은 자동으로 줄여서(최대 1600px) 올라가고, 영상은 **10~20초 짧게** 올리는 걸 추천해요(파일당 최대 60MB).
- **시간대**: 서버가 해외에 있어도 한국 시간(Asia/Seoul) 기준으로 계산해요. 따로 설정할 필요 없어요.
- **비용 요약**: 0원 = Render 무료 웹 서비스(+UptimeRobot 무료). 데이터 영구 보존이 필요할 때만 Render 유료(Starter + 1GB 디스크).

---

## 8. 자주 묻는 문제 (FAQ)

**Q. 배포 후 주소를 열었는데 하얀 화면이에요 / 한참 걸려요.**
무료 서버가 잠들어 있으면 깨어나는 데 30~60초 걸려요. 새로고침 한 번 해 보세요.

**Q. 사진 업로드가 실패해요.**
파일이 60MB를 넘지 않는지 확인해 주세요. 영상은 10~20초로 짧게. 사진 숙제에는 사진만, 영상 숙제에는 영상만 올릴 수 있어요.

**Q. 알림 테스트가 “알림이 전달되지 않았어요”라고 해요.**
`알림 켜짐` → `알림 끄기` → 다시 `알림 켜기` 로 구독을 새로 만들고 테스트해 보세요. iPhone은 홈 화면 앱인지, 알림 권한이 허용인지 확인하세요.

**Q. 아이폰에서 [알림 켜기]를 눌렀는데 안내 시트만 떠요.**
Safari 탭에서는 푸시가 안 돼요. 공유 → **홈 화면에 추가** 후, 홈 화면의 앱 아이콘으로 다시 열어 주세요.

**Q. Render 재배포 뒤에 학생/숙제가 사라졌어요.**
Render 무료 플랜의 로컬 저장소는 임시예요. [6-1 Supabase 연결](#6-1-supabase-무료-프로젝트-연결하기-재배포해도-데이터-유지-)을 해 두면 재배포해도 데이터가 그대로 남아요. (기본 학생 3명과 기본 숙제 목록은 빈 DB 에서 자동으로 다시 만들어져요)

**Q. 선생님 코드를 잊었어요.**
Render → Environment → `TEACHER_CODE` 값을 확인/수정하면 돼요.

**Q. 다른 무료 호스팅을 써도 되나요?**
네. Node 20 이상에서 `npm install` → `npm start` 가 되는 곳이면 어디든 됩니다. 영구 보존은 파일 저장(디스크/볼륨) 또는 Supabase 환경변수 4개로 해결하세요.

**Q. Supabase 를 연결했는데 `db.engine` 이 `sqlite` 로 나와요.**
Render → Environment 에 `DATABASE_URL` 이 실제로 들어갔는지(빈 값·오타·줄바꿈 확인), 저장 후 재배포했는지 확인하세요. 연결 문자열의 비밀번호가 틀리면 서버 로그에 `[db] PostgreSQL 초기화 실패` 가 찍혀요.

---

## 배포 체크리스트 (인쇄해서 체크!)
- [ ] 1단계: 내 컴퓨터에서 `npm install && npm start` → `localhost:3000` 입장 성공
- [ ] `npm run vapid` 로 VAPID 키 2개 확보
- [ ] 2단계: GitHub 저장소에 코드 올림
- [ ] 3단계: Render 배포 + 환경변수 4개(`TEACHER_CODE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) 입력
- [ ] (권장) Supabase 프로젝트 생성 → Render Environment 에 `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` 추가
- [ ] `/api/health` 에서 `ok:true` + `db.engine:"postgres"` + `storage.engine:"supabase"` 확인
- [ ] 4단계: 선생님 코드로 입장 → 학생 이름·초대 코드 확인 → 학생·학부모에게 전달
- [ ] 5단계: 폰 홈 화면 추가 → `알림 켜기` → `알림 테스트 보내기` 성공
- [ ] (선택) UptimeRobot으로 `/api/health` 5분마다 깨우기 (Render 잠들기 + Supabase 7일 비활성 방지)
- [ ] (선택) Render 유료 디스크 + `DATA_DIR=/var/data` (Supabase 없이 영구 보존하고 싶을 때)
