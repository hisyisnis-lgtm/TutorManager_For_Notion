# PWA 학생 진입 보호·최종 재승격 — 2026-11-29

**최종 운영 상태: v2.49.12 / 7fa1c565 / source3f539a3.** 정본 학생앱 준비·실제 브라우저 선행 확인 후 22:56 KST에 동일 검증 아티팩트를 재승격했다. Worker c707와 정본 사이트 afad, D1을 유지했다.

22:37 KST에 Cloudflare 공식 rollback API로 tiantian-chinese의 production 배포를 ac4248af-32b9-4733-879e-4ef8ac656682(v2.49.11, source762bb07)로 복구했다. 새 PWA 7fa1c565-9887-46f1-af7f-987b8ea07ee3(v2.49.12, source3f539a3)은 보존한다.

새 PWA의 구 학생 주소가 정본 학생앱으로 이동하지만, 정본 새 배포가 보호 단계에서 중단되어 신규 학생 진입이 끊길 수 있어 적용한 일시 조치다. Worker c707e87c-6045-44cd-bbec-5da0321b5cfa 100%와 D1 선적용 스키마는 유지했다. 코드·태그·새 빌드·고객 데이터 복원은 없다. production 포인터 전환 전 현재7fa·이전ac가 성공한 production 배포임을 조회하고 drift를 재확인했다.

## 직접 확인

- project.canonical_deployment는 ac4248af로 바뀌었다.
- 공식 PWA GET200, entry JS/vendor JS/CSS 모두 이전 ac 고유배포와 SHA-256이 같다.
- sw.js GET200이며 이전 ac와 SHA-256이 같다.
- Worker는 c707 100%로 그대로다.
- 기존에 열린 탭이나 설치된 Service Worker 캐시는 서버 포인터만으로 즉시 강제 교체되지 않는다. 이번 검사는 새 네트워크 응답을 확인한 것이다. 실학생 인증 동작을 새로 완료했다고 주장하지 않는다.

[구조화한 결과](pwa-safety-rollback.json).

## 동일 7fa 재승격 조건

Cloudflare는 성공했고 삭제되지 않은 production 배포를 rollback 대상으로 허용하며, 이전 버전으로 돌아간 뒤 더 새로운 배포를 다시 선택하는 것도 허용한다. preview 배포는 대상이 아니다. 현재 보존된 7fa의 environment=production, latest_stage.status=success, source3f539a3을 재조회했다. 이번 rollback 요청의 성공으로 현재 토큰의 Pages Write 실행 권한도 확인했다.

정본 학생앱이 준비됐다는 별도 진행 신호가 온 뒤, 직전 production이 여전히 ac인지와 7fa 성공·보존·동일 소스 상태를 다시 확인하고 POST /accounts/{account_id}/pages/projects/tiantian-chinese/deployments/7fa1c565-9887-46f1-af7f-987b8ea07ee3/rollback을 사용하면 같은 아티팩트를 재승격할 수 있다. 새 태그·빌드·코드 변경은 필요 없다. 이 조건은 초기 임시 복구 시점의 대기 조건이었다. 정본 준비와 root 진행 신호를 확인한 뒤 아래 최종 재승격을 완료했다.

공식 근거: [Pages Rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/), [Pages rollback API](https://developers.cloudflare.com/api/resources/pages/subresources/projects/subresources/deployments/methods/rollback/).

## 최종 재승격 완료 — 22:56 KST

2026-11-29T13:56:43.953Z에 production이 여전히 ac인지와 원래 7fa의 성공 production·source3f539 상태, 정본 afad/source55e23ce 및 Worker c707를 재확인했다. 공식 POST rollback API로 **기존 7fa 배포 자체**를 재승격했고 project.canonical_deployment=7fa/source3f539를 확인했다. 새 태그·빌드·코드·Worker·D1 변경은 없다.

공식 PWA GET200, 신규 index/vendor JS 및 CSS의 SHA-256이 원래 7fa와 모두 일치하고 sw.js도 GET200·동일 SHA다. 정본 사이트 afad와 Worker c707 100% 유지도 API로 확인했다. 기존 열린 탭의 캐시가 즉시 강제 교체된다는 뜻은 아니다. 실제 구 학생 링크의 브라우저 redirect 확인은 상위 작업에서 별도로 수행한다.

[재승격 메타데이터](pwa-repromotion-result.json), [공개 GET·아티팩트 확인](pwa-repromotion-public-verification.json).
