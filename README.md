<div align="center">
  <img width="128" height="128" alt="모여타 로고" src="./public/logos/logo_symbol.svg" />
</div>

<h1 align="center">모여타</h1>

<p align="center">
같은 방향으로 가는 사람들을 연결하는 지도 기반 동행 매칭 서비스<br/>
카풀 · 택시팟 자동 매칭 · 실시간 채팅 · 정산까지 한 흐름으로 이어집니다.
</p>

<p align="center">
  <a href="https://github.com/100-hours-a-week/KTB4-3rd-FE">Frontend</a> ·
  <a href="https://github.com/100-hours-a-week/KTB4-3rd-BE">Backend</a>
</p>

---

## 📌 Overview

<p>
  <img height="350" alt="카카오 로그인 화면" src="./docs/readme/login.jpg" />
  <img height="350" alt="동행 모집글과 커뮤니티 글 핀이 표시된 홈 지도" src="./docs/readme/home.jpg" />
  <img height="350" alt="지도 핀을 눌러 연 동행 모집 상세" src="./docs/readme/detail.jpg" />
  <img height="350" alt="택시팟 정산용 미터기 사진 확인 화면" src="./docs/readme/settlement.jpg" />
</p>

출퇴근 시간의 버스와 지하철은 붐비고, 택시는 혼자 타기에 비용이 부담됩니다.
**모여타**는 지도에서 주변의 동행 수요를 보여주고, 경로와 시간이 맞는 사람을 카풀이나 택시팟으로 연결합니다.

---

## 🛠 Tech Stack

### Frontend

- TypeScript, React 19
- Next.js 16 (App Router)
- Tailwind CSS 4, Base UI
- TanStack Query, Zustand
- React Hook Form, Zod

### Real-time & Map

- STOMP (WebSocket)
- Firebase Cloud Messaging
- Kakao Maps SDK

### Quality & Monitoring

- Vitest, Playwright, MSW
- Storybook, Chromatic
- Sentry, GA4, Microsoft Clarity

---

## ⚙️ Core Features

| 기능                | 설명                                                          |
| ------------------- | ------------------------------------------------------------- |
| 🔐 로그인           | 카카오 로그인, 회원가입                                       |
| 🗺️ 지도 홈          | 주변 동행 모집글과 커뮤니티 글을 핀과 목록으로 탐색           |
| 🚕 택시팟 자동 매칭 | 출발지, 도착지, 시간이 비슷한 이용자를 매칭해 채팅방으로 연결 |
| 🚗 카풀             | 차량과 경로를 등록해 동승자 모집, 동승 요청과 수락·거절       |
| 💬 실시간 채팅      | STOMP 기반 채팅, 운행 시작·종료 안내, 읽음 처리               |
| 💳 택시팟 정산      | 미터기 사진 분석으로 정산 요청, 송금 인증 사진 확인           |
| 🚦 혼잡도           | 지점별 혼잡, 지연, 사고 상태를 지도에 표시                    |
| 📝 커뮤니티         | 교통 상황과 출퇴근 정보 공유, 댓글                            |
| 🔔 알림             | 웹 푸시와 알림 목록, 알림에서 관련 화면으로 바로 이동         |
| ⭐ 평가·신고        | 운행 종료 후 동승자 평가, 부적절한 이용자와 채팅 신고         |

---

## 🏗 Architecture

```mermaid
flowchart LR
  subgraph Client[Browser]
    UI[React UI]
    Query[TanStack Query]
    Store[Zustand]
    Stomp[STOMP Client]
    SW[Service Worker]
  end

  Next[Next.js Server]
  API[Backend API]
  S3[(S3)]
  FCM[Firebase Cloud Messaging]
  Kakao[Kakao Maps]

  UI --- Query
  UI --- Store
  UI --- Stomp
  Query -->|/api| Next
  Next -->|rewrite| API
  Stomp <-->|채팅 · 매칭 · 정산 이벤트| API
  UI -->|presigned URL 업로드| S3
  FCM -->|웹 푸시| SW
  UI -->|지도 SDK 요청| Next
  Next -->|SDK 프록시| Kakao
```

### 폴더 구조

Feature-Sliced Design을 따르며, 의존성은 `_app → _pages → features → entities → shared` 방향으로만 흐릅니다.

```text
app/           # Next.js App Router 라우트, 전역 CSS
src/
├── _app/      # 전역 Provider와 앱 초기화
├── _pages/    # 화면 단위 slice
├── features/  # 사용자 행동 단위 기능
├── entities/  # 도메인 객체
└── shared/    # 공통 UI, API, 타입, 유틸리티
tests/         # 단위 테스트, E2E 테스트
```

Next.js의 예약 폴더와 이름이 겹치지 않도록 FSD의 `app`, `pages` 레이어는 `_app`, `_pages`로 둡니다.

---

## 📈 Result

| 개선                     | 이전             | 이후          | 관련 PR                                                          |
| ------------------------ | ---------------- | ------------- | ---------------------------------------------------------------- |
| 줌아웃 시 누락된 지도 핀 | 1,378개 중 113개 | **0개**       | [#543](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/543) |
| 웹폰트 용량 (3종 합계)   | 약 2.34MB        | **약 143KB**  | [#367](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/367) |
| 홈 TBT                   | 125.1ms          | **55.7ms**    | [#486](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/486) |
| 홈 LCP                   | 5,541.9ms        | **5,209.6ms** | [#486](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/486) |

> 지도 핀은 mock 데이터(강남) 기준이고, TBT와 LCP는 Lighthouse 3회 측정의 중앙값입니다.

---

## 🤔 Technical Decisions

- **지도 핀 타일 캐시**: 화면 좌표를 쿼리 키로 쓰면 지도를 조금만 움직여도 다시 요청했습니다. 조회 단위를 타일로 바꾸고 줌 레벨이 달라도 받은 타일을 재사용합니다. ([#535](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/535), [#536](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/536))
- **비동기 택시팟 매칭**: 매칭 요청은 접수만 하고, 완료는 WebSocket 이벤트로 받아 채팅방으로 이동합니다. 다시 들어와도 현재 매칭 상태에 맞는 화면으로 이어집니다. ([#480](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/480))
- **초기 로딩에서 덜 급한 코드 분리**: Sentry, Firebase, GA4, Clarity를 지연 로딩해 지도 로딩과 경쟁하지 않게 했습니다. ([#486](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/486), [#488](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/488), [#494](https://github.com/100-hours-a-week/KTB4-3rd-FE/pull/494))

---

## 🚀 Getting Started

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

[http://localhost:3000](http://localhost:3000)에서 실행됩니다. 지도를 보려면 `.env.local`에 `NEXT_PUBLIC_KAKAO_MAP_APP_KEY`가 필요합니다.
백엔드 없이 실행하려면 `NEXT_PUBLIC_USE_MOCK_API=true`를 추가해 MSW mock API를 사용합니다.

<details>
<summary>주요 명령어</summary>

| 명령어              | 설명                  |
| ------------------- | --------------------- |
| `pnpm dev`          | 개발 서버 실행        |
| `pnpm build`        | 프로덕션 빌드         |
| `pnpm typecheck`    | TypeScript 타입 검사  |
| `pnpm lint`         | Oxlint 정적 분석      |
| `pnpm format`       | Oxfmt 포맷팅          |
| `pnpm format:check` | 포맷 검사             |
| `pnpm test`         | Vitest 단위 테스트    |
| `pnpm test:e2e`     | Playwright E2E 테스트 |
| `pnpm storybook`    | Storybook 실행        |

</details>

<details>
<summary>환경 변수</summary>

전체 목록과 설명은 [`.env.example`](./.env.example)에 있습니다.

- **API**: `NEXT_PUBLIC_API_BASE_URL`은 브라우저의 요청 경로, `API_PROXY_TARGET`은 Next.js가 요청을 넘길 백엔드 주소입니다.
- **분석 도구**: `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_CLARITY_PROJECT_ID`가 비어 있으면 스크립트를 로드하지 않습니다. 로컬과 개발 환경에는 운영용 ID를 넣지 마세요.
- **Sentry**: 브라우저는 `NEXT_PUBLIC_SENTRY_DSN`, 서버는 `SENTRY_DSN`을 사용합니다. `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`는 소스맵을 업로드할 때만 필요합니다.

</details>

---

## 👩🏻‍💻 Contribution

| [<img src="https://github.com/yereong.png" width="100" alt="yereong" /><br/>yereong](https://github.com/yereong) | [<img src="https://github.com/H4R4n9.png" width="100" alt="H4R4n9" /><br/>H4R4n9](https://github.com/H4R4n9) |
| :--------------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------: |
|                                  프론트엔드 기능 개발, 디자인 시스템, 성능 개선                                  |                                             CI/CD, 배포 워크플로                                             |
