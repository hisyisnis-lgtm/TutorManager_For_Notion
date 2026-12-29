# 운영 전 검사와 수동 복구

## 운영 원본과 재현

2026년 12월 15일 배포된 공통 Worker `634a8357-1d9a-428d-a34e-2f16fafd525a`에는 이전 Git 커밋 `dcbc99049375896a0d2e13c6af40502bd721c172` 외에 성조다락방 로그인·저장·통계 관련 변경이 있었다. 운영 배포 기록의 원본 278개 파일과 당시 변경 목록 19개(추가 2개 포함)를 대조했다. 이전 커밋에 누락된 19개 파일만 복원한 소스가 `1fd178a38531d511b29d135cfae7f50ad4955213`이다.

Wrangler 4.172.1의 dry-run 번들, 당시 보관한 번들, Cloudflare가 제공한 실제 운영 버전의 주 모듈이 모두 일치했다. SHA-256은 `bba9dfcb44b7eb99cff6932781a86665709500e644e750af365f32aed0aaf76d`이다. 이 근거로 `02_devtools/worker-release-baselines.json`에 해당 버전과 공급자 ETag를 등록했다. 실제 Worker 코드, 데이터, 스케줄, 바인딩은 전환하지 않았다.

2026년 12월 29일 NICEPAY 결제 접근 범위를 조정한 운영 버전 `bcb3022b-d69e-46c3-99af-4e04c3509935`의 소스를 `18cdf63c601f89b34cbb897db7b9b94ddec456c8`에 복원했다. 직전 main에서 결제 접근 제어 두 파일과 통합 테스트만 변경했다. Wrangler 4.172.1 dry-run 출력의 로컬 의존성 경로 주석을 운영 빌드와 같은 경로로 맞춘 뒤 보관본 및 Cloudflare 주 모듈과 대조했다. 세 파일의 SHA-256은 모두 `8d4da262d2b6d3ee8f50111f97495c1f13508367dded49d1a3696c9e641bbf48`였다. 운영 바인딩 64개와 비로그인 구매 제한을 확인했다.

## 검사와 실패 알림

- `ci-pwa-build.yml`은 전체 앱 테스트와 린트·감사 후 강사·학생 빌드 결과를 별도 Chrome 프로필로 검사한다. 실제 배포 경로도 각자의 조립본으로 다시 확인한다. 루트에서 `npm ci --prefix .github/browser --ignore-scripts --no-bin-links` 후 `node 02_devtools/app-preview.mjs pwa` 또는 `node 02_devtools/app-preview.mjs student`를 실행한다. pwa/dist 또는 pwa/dist-student 및 Chrome이 필요하다. `--evidence`를 추가하면 로컬 검수 화면을 남긴다. 원격 요청·서비스 워커 실행을 막은 격리된 시험이다.
- Worker에서 `npm ci` 후 `npm test -- tests/worker-preview.test.js`로 실제 진입 코드와 임시 D1·R2를 실행한다. 홈페이지·관리자·학생앱·강사앱의 API 형식, 인증·권한, 후기 사진 공개 전후, 학생 승인·철회, 수업·숙제, 예약 등을 검증한다. 두 앱의 배포 전에도 동일한 검사를 요구한다. 공통 Worker는 기존 `npm run deploy`에서 전체 Vitest와 Wrangler dry-run, 운영 응답, 최신 main의 CI 및 알림 설정을 확인한다. GitHub CLI 인증과 Cloudflare 권한이 필요하다.
- 앱·Worker main CI 실패는 기존 긴급 알림을 유지한다. 강사 배포·학생 후보 실패는 기본 브랜치의 `alert-release.yml`이 고정 문구로 전달한다. 로컬 Worker 배포 실패 시 같은 워크플로를 GitHub CLI로 호출한다. GitHub 접속 자체가 불가능하면 오류를 로컬에 표시한다. 비밀과 회원·수업 데이터는 알림에 넣지 않는다.
- 홈페이지·관리자·학생앱 운영 전환은 HanulWebsite의 별도 절차를 따른다. 이 저장소에서 홈페이지를 올리거나 이전 배포를 재실행하지 않는다.

## 직전 버전으로 수동 전환

운영 장애 시 먼저 어떤 서비스가 원인인지 확인한다. 이 명령은 배포·CI에서 자동 실행되지 않는다. 태그를 다시 발행하거나 과거 코드를 빌드하지 않는다.

1. 앱 저장소 루트에서 `node 02_devtools/release-recover.mjs pwa` 또는 `node 02_devtools/release-recover.mjs worker`로 조회한다. 기본 동작은 읽기 전용이다. 환경에 기존 Cloudflare 계정과 토큰이 필요하고 Worker에는 설치된 Wrangler가 필요하다. Pages는 직전 성공한 운영본의 진입·설치·정적 파일을 검사한다. Worker는 단일 버전·이력·스키마·구성 파일을 검사한다.
2. 승인 전 직전 버전의 검사 결과, API·세션·DB 호환성, 기존 앱 탭과 캐시 및 보안 영향, 서비스별 알림을 확인한다. 비밀번호·권한·세션 정책이나 외부 연동에 영향이 있으면 수정 버전을 우선한다. 특히 12월 15일 이전 게임 로그인 정책으로 전환할 때는 기존 세션 호환성을 별도로 확인한다.
3. 별도 수동 전환 승인을 받은 경우에만 깨끗한 최신 공식 main에서 같은 명령 뒤에 `--restore <현재 배포 ID> <직전 target ID> --compatibility-reviewed`를 붙인다. Worker의 target은 버전 ID다. 검사 중 대상이 달라지면 중단한다. [Pages 복구](https://developers.cloudflare.com/pages/configuration/rollbacks/)와 [Worker 복구](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)는 서로 독립적으로 실행한다. 임의 과거 버전, 연속 복구, 분할 트래픽 전환은 허용하지 않는다.
4. 전환 후 확인이 실패하면 자동 재시도하지 않는다. 실제 배포 상태와 활성 버전을 확인하고 `.tmp_qa/release-gate` 아래의 해당 기록을 대조한다. 공개 경계와 앱을 다시 확인한다. DB·결제·발송 내역에는 이 도구가 쓰기 작업을 하지 않는다.
