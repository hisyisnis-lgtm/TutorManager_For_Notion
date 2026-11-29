# PWA v2.49.12 운영 배포 및 GET 검증

- 정식 태그: `v2.49.12`
- 소스: `3f539a3dcf91ffce0704ea3bb778622191795a2e`
- [정식 태그 배포 workflow](https://github.com/hisyisnis-lgtm/TutorManager_For_Notion/actions/runs/46267237903): success
- [동일 소스 main CI](https://github.com/hisyisnis-lgtm/TutorManager_For_Notion/actions/runs/46267183196): success
- 운영: https://tiantian-chinese.pages.dev
- 배포 고유 URL: https://7fa1c565.tiantian-chinese.pages.dev
- Cloudflare 공식 운영 배포 ID: `7fa1c565-9887-46f1-af7f-987b8ea07ee3`
- 공식 배포 metadata: production / success / `Deploy v2.49.12` / 위 소스 SHA 일치

태그 workflow에서 동일 소스 검사 → 직전 운영 자산 보존 → 배포 직전 재확인 → Pages 배포 → 운영 GET 검증 → 증거 artifact 업로드가 모두 성공했다. 실제 단위 테스트는 **159파일 / 1954개 모두 통과**, 린트 통과, 디자인 감사는 **ERROR 0 / WARN 26 / REVIEW 44**다. 배포 완료 후 검증 기록의 `verifiedAt`은 `2026-11-29T13:27:20.238Z`다.

## 자산 및 이전 세션

- 신규 코드 자산 103개, 직전 세대 보존 자산 145개.
- 직전 `/assets/PricingPage-CCVPMNma.js` 1개는 기존 공개 가격 보호 정책에 따라 제외했다.
- 공식 `pages-release` 검증은 운영 도메인과 고유 URL에서 각각 자산 251개를 GET하고 해시를 대조했다.
- 별도 검증에서도 신규 entry/CSS/vendor/학생 인증 이관과 이전 entry/vendor/게임 자산을 두 URL에서 14회 GET해 SHA256 일치를 확인했다.
- artifact 파일 1166개와 공식 업로드 파일 1164개의 차이는 Pages 설정 파일 `/_headers`, `/_redirects` 두 개다.

## 문서·헤더·인증 경계

두 도메인의 `/`, `/personal`, `/personal/`, 가짜 코드의 기존 `/personal/.../homework/...`, `/student/...`, `/student-session-transfer`는 모두 같은 신규 SPA HTML을 200으로 반환했다. 실행 entry는 `/assets/index-kSBnFowN.js`, HTML SHA256은 `e2a12354c6b5e6f05cff0d6ec37d6935e9ad3f96d733ee3ebdacd12b8c448b70`다.

`/intro`는 공식 웹 루트, `/group-class`는 공식 수업 안내, `/consent`는 공식 동의서로 301 응답했다. `/pricing`은 기존 정적 공유 문서로 200 응답했다. `/privacy`는 SPA HTML 200을 확인했으며, 실제 화면 렌더와 클라이언트 이동은 별도 브라우저 검수 범위다.

운영 HTML에 `no-referrer`, `nosniff`, `X-Frame-Options: DENY`, HSTS, Permissions-Policy와 CSP가 적용됐다. CSP에 허용된 inline script SHA256은 실제 HTML의 스크립트 내용과 일치했다.

Worker에는 쿠키·인증정보 없이 GET만 보냈다. 알림·학생 정보·동의서·게임 회원 경로는 401을 반환했고, 허용하지 않은 Origin의 게임 회원 경로는 403을 반환했다. 실제 학생 정보 조회, OTP 발송, 카카오 알림, 결제·수업 저장은 수행하지 않았다. 기존 계정 로그인과 클라이언트 PKCE 이관의 실제 브라우저 확인은 이 GET 검사로 대체하지 않는다.

## 롤백 기준

직전 PWA 운영 배포는 `ac4248af-32b9-4733-879e-4ef8ac656682`, 소스 `762bb07d4287931b58230213a5aa8c2ef817b95c`다. Cloudflare 공식 이전 배포 metadata와 workflow의 `previous` 기록이 일치했다. 이번 검수에서는 롤백이나 추가 배포를 실행하지 않았다.

## 증거

워크스페이스 `.tmp_qa/integrated-app-release-20261129/` 아래에 다음 파일을 보관했다.

- `pwa-deploy-workflow-final.json`, `pwa-main-ci-final.json`, `pwa-tag-deploy-run.log`
- `pwa-production-after.json`, `pwa-production-get.json`, `pwa-production-assets.json`, `pwa-deploy-summary.json`
- `pwa-release-artifact-46267237903-1/.tmp_qa/release-gate/pwa/release.json`

배포 검증 과정에서 소스 변경·추가 dispatch·태그 조작·중복 배포는 수행하지 않았다.
