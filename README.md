# 과외 숙제 관리 PWA

**초대 코드 입장 · 주간 숙제 계획 · 사진/영상 인증 · 웹 푸시 알림**이 실제로 동작하는 과외 숙제 관리 앱입니다.
`tutor-homework-app/index.html` 다크 테마 시안의 디자인(`#0F1115` / `#161920` / `#1E222B`, 보더 `#2A2F3A`, Pretendard, 화이트 주 버튼, 그린·앰버·레드·블루 상태 배지)을 그대로 계승했어요.

- 프런트: 의존성 없는 바닐라 HTML/CSS/JS PWA (`public/`, 번들러·빌드 없음)
- 백엔드: Node.js + Express + SQLite(`better-sqlite3`) 또는 **Supabase PostgreSQL**(`pg`) + **Supabase Storage** + `web-push`(VAPID) + `multer` 업로드 + 내장 스케줄러
- 영구 저장: `DATABASE_URL` 이 있으면 PostgreSQL, `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 가 있으면 Supabase Storage(비공개 버킷)로 자동 전환 — 없으면 기존 로컬 SQLite·디스크 그대로 동작
- 실행: **`npm install && npm start`** → http://localhost:3000
- 배포: [DEPLOY_GUIDE.md](./DEPLOY_GUIDE.md) (초보자용 Render 무료 배포 + 아이폰/안드로이드 홈 화면·알림 설정)
- 화면 시안: [screens/](./screens) (390px 다크 테마 실제 작동 화면 9장)

## 화면 시안 (실제 작동 화면 캡처)

| 파일 | 화면 |
|---|---|
| `screens/01-입장-초대코드.png` | 첫 화면 — 초대 코드 입력 + 웹 푸시 / 홈 화면 추가 안내 |
| `screens/02-학생-숙제나누기.png` | 학생 — 주간 숙제 항목 → 요일 배분 · 마감 시간 · 자동 균등 분배 · 계획 보내기 |
| `screens/03-학생-오늘숙제인증.png` | 학생 — 오늘 숙제, 사진 업로드 미리보기 / 영상 올리기 / 쌤 한마디 |
| `screens/04-학생-내기록.png` | 학생 — 주간 달성 그리드 + 모은 인증 |
| `screens/05-선생님-현황판.png` | 선생님 — 학생별 현황·알림·초대 코드·미제출/권고 버튼·`+ 학생 추가` |
| `screens/05b-선생님-학생추가코드발급.png` | 선생님 — 이름만 입력해 학생을 추가하면 학생용·학부모용 초대 코드가 바로 발급되는 시트 |
| `screens/06-선생님-출제및인증확인.png` | 선생님 — 인증 확인·한 줄 피드백·새 숙제 출제·이번 주 숙제 목록 |
| `screens/07-선생님-권고톤선택시트.png` | 선생님 — 숙제 권고 보내기 3가지 톤(기본/간단/수험생) 시트 |
| `screens/08-학부모-숙제현황.png` | 학부모 — 보기 전용 자녀 현황(이번 주 달성률·요일별·최근 인증/피드백) |

## 역할 · 초대 코드

회원가입은 없고, 코드 하나로 역할이 결정되며 **역할별 화면이 완전히 분리**됩니다.

| 역할 | 코드 (초기값) | 열리는 화면 |
|---|---|---|
| 선생님 | `TEACHER_CODE` (기본 `T-2027`) | 전체 관리 (현황판 · 출제/확인 · 권고 · 학생 추가 · 이름/코드 관리) |
| 민서 | 학생 `MS-4821` / 학부모 `P-MS-4821` | 학생 = 본인 화면만 · 학부모 = 본인 자녀 보기 전용 |
| 지우 | 학생 `JW-7315` / 학부모 `P-JW-7315` | 〃 |
| 도윤 | 학생 `DY-2094` / 학부모 `P-DY-2094` | 〃 |

- 학생은 **학년 없이 이름만** 표시해요. (`민서`, `지우`, `도윤`)
- 선생님 화면 `오늘 현황판`의 **`+ 학생 추가`** → 이름만 입력하면 학생용(`ST-####`)·학부모용(`P-ST-####`) 초대 코드가 바로 발급되고, 결과 시트에서 각각 복사할 수 있어요. 새 코드로 바로 학생·학부모 입장이 가능해요.
- 선생님 화면에서 학생 이름 수정과 학생/학부모 코드 재발급이 가능해요. (재발급 시 예전 코드는 즉시 401 / 이름은 1~15자 · 공백 불가)
- 서버는 모든 `/api/teacher/*`, `/api/student/*`, `/api/parent/*`, `/api/media/*` 요청에서 세션 역할과 소유자를 검사해요.
  학생 토큰은 본인 `student_id` 데이터에만 접근하고, 학부모 토큰은 쓰기 API가 전부 403이며 본인 자녀만 조회돼요. 인증 사진/영상도 토큰 없이는 401, 다른 학생은 403이에요.

## 기능 요약

### 선생님
- **오늘 현황판**: 학생별 상태(확인 완료 · 인증 대기 · 계획 완료 · 미제출), 오늘 항목별 미니 목록, 알림 목록(읽지 않음 배지, 모두 읽음, 지난 알림 더 보기)
- **학생 추가**: `+ 학생 추가` → 이름만 입력 → 학생용·학부모용 초대 코드 자동 발급 + 결과 시트에서 각각 복사
- **초대 코드**: 학생/학부모 코드 탭 복사 · 코드 재발급 · 이름 수정
- **숙제 권고 보내기**: 3가지 톤 — 기본 `오늘 계획한 숙제 마무리해 주세요.` / 간단 `오늘 숙제 체크! 인증 올려 주세요.` / 수험생 `오늘 계획분만 마무리하고 쉬세요.`
- **출제 · 확인**: 새 숙제(사진/영상 인증) 출제 · 삭제 · 요일 배정 현황, 올라온 인증 확인 + 한 줄 피드백, 확인 완료 목록

### 학생
- **숙제 나누기**: 선생님이 낸 숙제를 요일에 담기/빼기, `자동 균등 분배`, 날짜별 마감 시간 설정, `선생님께 계획 보내기`(못 담은 숙제가 있으면 경고 시트)
- **오늘 숙제**: 마감 카운트다운·진행률, 사진/영상 실제 업로드(사진은 브라우저에서 1600px·560px 썸네일로 자동 압축, 영상은 첫 프레임 썸네일 생성), 확인 전 `다시 올리기`, 확인 후 쌤 한마디 표시, 크게 보기
- **내 기록**: 이번 주 달성 그리드(완료/진행/미제출/예정), 통계, 모은 인증 내역(피드백 포함)

### 학부모 (읽기 전용)
- 이번 주 달성률(완료·남은 숙제·미제출·진행 바), 요일별 계획·마감 시간·제출 여부, 최근 인증·선생님 피드백
- 수정/권고/재발급 등 쓰기 UI·API 없음

### 알림 (웹 푸시 1가지 · 카톡 공유 없음)
| 시점 | 대상 | 푸시 문장 |
|---|---|---|
| 계획 확정 | 선생님 | `[이름] 학생이 이번 주 숙제 계획을 세웠어요 (총 N건)` |
| 인증 제출 | 선생님 | `[이름] 학생이 [항목] 인증을 보냈어요.` |
| 마감 경과 미제출 (스케줄러, 하루 1회) | 학생 | `오늘 해야 할 숙제가 마무리되지 않았어요.` |
| 〃 | 선생님 | `[이름] 학생이 오늘 해야 할 숙제를 하지 않았어요.` |
| 숙제 권고 | 학생 | 선택한 톤 문장 |
| 인증 확인 | 학생 | `쌤이 [항목] 인증을 확인했어요. “한 줄 피드백”` |

- PWA: `public/manifest.webmanifest`, `public/sw.js`(오프라인 껍데기 캐시 + `push`/`notificationclick`), 아이콘 SVG/PNG(192·512·maskable·apple-touch·badge)
- iOS Safari 미설치 상태에서는 “홈 화면에 추가” 안내 배너/시트를 자동 표시, Android Chrome은 `beforeinstallprompt`로 설치 배너 표시
- 상단 `알림 켜기` 배지 → 권한 요청 → `pushManager.subscribe` → 서버 구독 저장. 다시 누르면 **알림 테스트 보내기 / 알림 끄기**
- VAPID 키: 환경변수 우선 → 없으면 DB 저장 → 없으면 첫 실행 시 자동 생성
- 스케줄러: `CHECK_INTERVAL_MS`(기본 60초)마다 오늘 배정·마감 시간·미제출을 확인해 (학생, 날짜)당 한 번만 발송. 그날 숙제를 다 인증하면 미제출 알림은 읽음 처리되어 배너가 내려감.
- 모든 날짜/시간 계산은 서버·클라이언트 모두 **Asia/Seoul** 기준

## 프로젝트 구조

```
tutor-homework-pwa/
├─ server.js                 Express 앱 · 정적 파일 · 라우터 마운트 · 스케줄러 시작
├─ package.json              npm install && npm start (빌드 없음)
├─ render.yaml               Render Blueprint (무료 웹 서비스)
├─ .env.example / .node-version / .gitignore
├─ DEPLOY_GUIDE.md           초보자용 한국어 배포·폰 설정 가이드
├─ src/
│  ├─ time.js                Asia/Seoul 날짜/주간(월~일)/마감 계산
│  ├─ db.js                  DB 파사드 — DATABASE_URL 유무로 PostgreSQL/SQLite 엔진 자동 선택
│  ├─ db/sqlite.js           SQLite 스키마 · 시드(학생 3명·기본 숙제) · 데이터 접근
│  ├─ db/pg.js               PostgreSQL(Supabase) 스키마 · 시드 · 비동기 데이터 접근 (동일 인터페이스)
│  ├─ storage.js             업로드 저장소 어댑터 — Supabase Storage(비공개 버킷) / 로컬 디스크
│  ├─ async-handler.js       Express 4 async 라우트 오류 전달 헬퍼
│  ├─ auth.js                초대 코드 판별 · 세션 토큰 · 역할 가드 · 로그인 시도 제한
│  ├─ data.js                학생/학부모/선생님 응답 형태 조립
│  ├─ notify.js              알림 DB 기록 + 웹 푸시 발송
│  ├─ push.js                VAPID · web-push 발송 · 실패 구독 정리 · push_logs
│  ├─ scheduler.js           마감 경과 미제출 체크 (중복 방지)
│  └─ routes/
│     ├─ auth.js             /api/auth/* · /api/me · /api/push/*
│     ├─ teacher.js          /api/teacher/* (선생님 전용)
│     ├─ student.js          /api/student/* (학생 본인 전용 · multer 업로드)
│     ├─ parent.js           /api/parent/home (학부모 읽기 전용)
│     └─ media.js            /api/media/:id/:variant (역할·소유자 검증)
├─ public/
│  ├─ index.html             PWA 껍데기 + SVG 아이콘 심볼
│  ├─ styles.css             기존 다크 테마 CSS + 로그인/알림/설치 안내 추가분
│  ├─ app.js                 화면 렌더링 · API 연동 · 푸시 구독 · 20초 폴링
│  ├─ sw.js / manifest.webmanifest
│  ├─ fonts/PretendardVariable.woff2
│  └─ icons/ (icon.svg, 192, 512, maskable-512, apple-touch-icon, badge-72)
├─ scripts/
│  ├─ make-icons.py          PWA 아이콘 생성
│  ├─ make-demo-assets.py    스크린샷용 샘플 공책 사진·영상 생성
│  └─ capture-screens.mjs    데모 데이터 시드 + Playwright 390px 캡처
├─ test/
│  ├─ api-test.mjs           API 통합 테스트 (173개 항목, 목 HTTPS 푸시 서버 포함 · 로컬 SQLite 모드)
│  ├─ ui-test.mjs            Playwright UI 종단간 테스트 (61개 항목)
│  ├─ pg-engine-test.mjs     PostgreSQL 엔진·라우트·스케줄러 검증 (pg-mem 메모리 PG, 92개 항목)
│  └─ storage-supabase-test.mjs  Supabase Storage 모의 서버로 업로드·미디어·삭제 검증 (31개 항목)
├─ screens/                  디자인 시안 9장 (실제 앱 캡처 · 01~08 + 05b)
└─ data/                     (런타임 생성, gitignore) app.db · uploads/
```

## API 한눈에 보기

| 메서드 · 경로 | 권한 | 설명 |
|---|---|---|
| `POST /api/auth/login` | 공개 | `{code}` → `{token, role, ...}` (5분 20회 제한) |
| `GET /api/me` / `POST /api/auth/logout` | 로그인 | 내 역할·오늘 날짜 / 로그아웃 |
| `GET /api/push/key` | 공개 | VAPID 공개키 |
| `POST /api/push/subscribe` · `unsubscribe` · `test` | 로그인 | 구독 저장·해제·테스트 발송 |
| `GET /api/teacher/board` · `check` | 선생님 | 현황판 · 출제/확인 데이터 |
| `POST /api/teacher/items` · `DELETE /api/teacher/items/:id` | 선생님 | 숙제 출제·삭제 |
| `POST /api/teacher/students` | 선생님 | `{name}` → 학생 추가 + 학생·학부모 초대 코드 자동 발급 |
| `POST /api/teacher/students/:id/rename` · `regenerate-code` · `recommend` | 선생님 | 이름·코드·권고 |
| `POST /api/teacher/submissions/:id/confirm` | 선생님 | 확인 + 한 줄 피드백 |
| `POST /api/teacher/notifications/:id/read` · `read-all` | 선생님 | 알림 읽음 |
| `GET /api/student/home` | 학생 | 계획·오늘·기록·알림 한 번에 |
| `PUT /api/student/due` · `POST /api/student/assign` · `assign/remove` | 학생 | 마감 시간·요일 배분 |
| `POST /api/student/auto-split` · `send-plan` | 학생 | 자동 균등 분배·계획 확정 |
| `POST /api/student/submissions` (multipart `file`, `thumb`) | 학생 | 오늘 숙제 사진/영상 인증 |
| `DELETE /api/student/submissions/:id` | 학생 | 확인 전 다시 올리기 |
| `GET /api/parent/home` | 학부모 | 본인 자녀 보기 전용 |
| `GET /api/media/:id/:variant?t=토큰` | 선생님 / 본인 / 학부모 | 인증 원본·썸네일 (소유자 검증) |
| `GET /api/health` | 공개 | 상태 확인 (`db: {ok, engine}` · `storage: {engine}` · `push` 요약, 가벼운 `SELECT 1`) |

## 로컬 실행 · 테스트

```bash
npm install
npm start                # http://localhost:3000
npm test                 # API 통합 테스트 (테스트용 서버 자동 기동, 실제 HTTP·업로드·푸시 발송 경로 검증)
npm run test:ui          # Playwright UI 종단간 테스트 (playwright 모듈 필요)
npm run test:pg          # PostgreSQL 엔진 + Express 라우트 + 스케줄러 (pg-mem 메모리 PostgreSQL)
npm run test:storage     # Supabase Storage 모의 서버로 업로드·미디어 스트리밍·삭제 검증
npm run vapid            # VAPID 키 생성
npm run screens          # 데모 시드 + screens/ 캡처 (playwright + python3 PIL/ffmpeg 필요)
```

### 테스트가 확인하는 것
- **API (`test/api-test.mjs`, 173개 통과)** — 초대 코드 로그인/역할 분리(403·401), 학생 추가·초대 코드 자동 발급(발급 코드로 학생/학부모 로그인 · 권한 없는 토큰 401/403 · 이름 1~15자/공백 검증), 학년 표기 없음(응답에 `grade` 필드 없음), 구독·발송(aes128gcm·VAPID 헤더를 로컬 목 HTTPS 서버로 수신, 실패 구독 기록), 숙제 출제·배분·자동 분배·마감·계획 보내기(409 UNPLACED 포함), 사진/영상 업로드·타입 검증·다시 올리기, 선생님 확인/피드백, 미디어 접근 제어(본인 외 403), 학부모 요약, 미제출 스케줄러 문장·중복 방지·완료 시 해제, 권고 3톤, 이름/코드 재발급(옛 코드 401), 서버 오류 로그 0건
- **UI (`test/ui-test.mjs`, 61개 통과)** — 실제 Chromium 390px에서 코드 입장(오류 코드 포함) → 숙제 담기 → 자동 균등 분배 → 마감 시간 변경 → 계획 보내기 → 사진 선택·미리보기·인증 제출 → 내 기록 → 선생님 확인·피드백·새 숙제 출제·권고(수험생) → **`+ 학생 추가`(이름만 → 코드 즉시 발급·복사) → 새 학생·학부모 코드로 바로 입장** → 학부모 보기 전용 → 학생 화면 배너/쌤 한마디 반영, 학년 표시 0건, 콘솔·서버 오류 0건
- **PG·Storage 코드 경로 (`test/pg-engine-test.mjs` 92개 · `test/storage-supabase-test.mjs` 31개 통과)** — PostgreSQL 호환 메모리 DB(pg-mem)와 Supabase Storage 모의 서버로 스키마·시드·전체 CRUD·라우트·스케줄러·사진 업로드/미디어 스트리밍/삭제를 검증 (실제 원격 Supabase 접속 검증은 아님)
- **화면 캡처 (`scripts/capture-screens.mjs`)** — 9개 화면(01~08 + 05b), 390px 다크 테마, 가로 넘침 0 · 탭바 겹침 0 · 시트 뷰포트 내 표시 확인, 콘솔 오류 0건
