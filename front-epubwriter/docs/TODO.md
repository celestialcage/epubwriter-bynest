# TODO

> 2026-12-02 코드 기준으로 다시 정리. 예전 체크리스트는 git 기록에 있음.
> 규칙: **Drizzle 마이그레이션 중(feat/drizzle)에는 동작 변경 금지.** 고치고 싶은 게 보이면 아래 "마이그레이션 중 발견"에 적기만 하고, 머지 후에 처리한다.

---

## 1. 진행 중: TypeORM → Drizzle 마이그레이션 (`feat/drizzle`)

### 준비
- [x] worktree 분리 (운영 폴더와 개발 폴더 분리)
- [x] 운영 `synchronize: false` (main)
- [x] 개발용 스냅샷 DB + `dev-back.sh` (포트 3011)
- [x] API 응답 저장/비교 스크립트 `scripts/api-snapshot.mjs`, `before` 저장
- [x] 자동 백업 (main) — 전환 전에 먼저

### 교체 (서비스 하나 = 커밋 하나, 끝날 때마다 `api-snapshot.mjs after-xxx`로 diff)
- [x] drizzle-orm / drizzle-kit 설치, `drizzle.config.ts`
- [x] `drizzle-kit pull`로 `schema.ts` 생성 + 날짜 커스텀 타입 (`'YYYY-MM-DD HH:MM:SS'` UTC 텍스트 유지)
- [x] Nest Drizzle provider/모듈 (TypeORM과 잠시 공존)
- [x] `docu.service`
- [x] `docu-cleanup.service` (지금은 내용이 전부 주석)
- [x] `epub.service`
- [x] `folder.service`
- [x] `trash.service` (트랜잭션 많음 — 화면에서 삭제/복원 직접 해보고 비교)
- [x] TypeORM 의존성/엔티티/설정 제거

### 머지 전 체크
- [x] 포트 3011 → 3010 되돌리기 (`main.ts`, `vite.config.ts`)
- [x] 최신 스냅샷으로 `before`(main) / `after`(feat) 마지막 비교
- [x] 전환 당일: 운영 서버 종료 → 수동 백업 → Drizzle 빌드 실행 → 이상하면 이전 빌드로 롤백

### 마이그레이션 중 발견 (나중에 처리할 것 / 궁금한 점)
- 휴지통 DTO가 데이터 구조에 엄격함: 휴지통 문서의 챕터 연결이 이상하면 `/trash` 전체가 500 (`TrashDocuDto.from`에서 throw)
- `ConfigModule.forRoot()`가 `.env`를 읽기 전에 `typeORMConfig`, `NODE_ENV` 체크가 계산됨 → `.env`로 넣은 값은 적용 안 됨. Drizzle 설정 만들 때 같이 정리
- drizzle-kit 마이그레이션 기준점(baseline)은 머지 후 수정된 schema.ts로 다시 만들 것
- 테스트 환경(:memory:)에서는 TypeORM과 Drizzle이 서로 다른 메모리 DB를 보게 되므로, 테스트 정비는 TypeORM을 제거한 뒤에 하기
- 이름 변경에는 같은 부모 아래 이름 중복 검사가 없음 (생성은 409, 변경은 허용) → 머지 후 맞추기
- moveParent()는 쓰이지 않아서 삭제함 → "폴더 이동 API"는 새로 구현
- sortOrder 동점은 id 순으로 정렬하기로 함 (3a)
- 살아 있는 같은 이름 형제가 있을 때 복원	그대로 복원됨 → 같은 이름이 두 개 생김 (이름 중복 검사 유지할지 살짝 고민...)
- (여기에 계속 추가)

---

## 2. 미구현 기능 (머지 후)

### 백엔드
- [ ] 챕터/문서 순서 변경 API — `folder.service.ts`의 `reorder()`가 빈 함수
- [ ] 폴더 이동 API (책 → 다른 시리즈 등) — `moveParent()`는 서비스에만 있고 컨트롤러 없음, user/kind 검증 다시 짜기
- [ ] 휴지통 비우기 (전체 영구삭제)
- [ ] 휴지통 여러 개 한꺼번에 복원/영구삭제
- [ ] 휴지통 자동 정리 (N일 지난 항목) — `docu-cleanup.service` 주석 코드, 그룹 단위 정책에 맞게 다시
- [ ] 폴더 이름 중복 검사 제거 (생성에만 있고 이름 변경·복원에는 없음, 앱이 id 기반이라 필요 없음) → 필요하면 프론트에서 경고만

### 프론트
- [ ] 사이드바(1단) "새 시리즈 추가" 버튼 연결 — `AppLayout.tsx`에 `TODO: 모달 띄우기 로직` 두 군데
- [ ] 챕터/문서 순서 변경 UI (위아래 버튼 → 나중에 드래그앤드롭)
- [ ] 폴더 이동 UI
- [ ] 휴지통 비우기 / 여러 개 선택 UI
- [ ] 챕터 제목 수정

---

## 3. 정리할 것 (기술 부채)
- [ ] 테스트 다시 세우기
  - 단위 테스트: TypeORM Repository mock 기반이라 Drizzle 전환 후 새로 작성
  - e2e: `marked`(ESM) jest 변환 설정, 테스트 DB 스키마 생성 방식, 옛 API(`/docu/:id/export/epub`) 테스트 교체
- [ ] ESLint 설정 오류: `.eslintrc.js`의 `@typescript-eslint/no-misused-promises`에 `'on'` → `'error'`(또는 `'warn'`)로 고쳐야 `npm run lint`가 돌아감
- [ ] `userId = 'shabet'` 하드코딩 (컨트롤러 4곳) — 인증 붙일 때
- [ ] 안 쓰는 코드 정리: 주석 처리된 CORS/옛 proxy 설정, 컨트롤러의 옛 epub export 주석 등

---

## 완료된 것 (요약)
- 시리즈/책/챕터 생성·이름 변경·휴지통 이동, 문서 생성·조회·수정·휴지통 이동
- 1단(시리즈/책), 2단(챕터/문서) 사이드바
- 시리즈/책 EPUB 메타데이터 조회·수정 (책은 시리즈 값 상속), 메타데이터 패널 접기
- 책 단위 EPUB 다운로드
- 휴지통 조회, 그룹 단위 복원/영구삭제
- 작성 중 이탈 방지(unsaved 가드)
- 운영: Nest가 프론트 빌드를 함께 서빙 (`start:prod`)