// @vitest-environment node
import { describe, expect, it } from 'vitest';
import createViteConfig from '../../vite.config.js';

const transform = createViteConfig({ mode: 'student' }).plugins.find(plugin => plugin.name === 'student-app-security-and-assets').transform;

describe('학생 빌드 정적 자산 경로 치환', () => {
  it.each([
    'C:/project/pwa/src/api/pandaApi.js',
    'C:\\project\\pwa\\src\\api\\pandaApi.js',
  ])('API 모듈 %s의 같은 origin 판다 요청 경로를 보존한다', id => {
    const source = "studentAppJson(action ? '/panda/action' : '/panda', options);";
    expect(transform(source, id)).toBeNull();
  });

  it('UI의 이미지와 동적 자산 base는 학생 범위 안으로 옮긴다', () => {
    const source = "const UI_ASSETS = '/panda/ui/'; const image = '/panda/ui/room.svg'; const logo = '/logo/logo-red.png'; const icon = '/pwa-192x192.png';";
    const result = transform(source, 'C:/project/pwa/src/components/ui/PandaGameView.jsx');
    expect(result.code).toContain("UI_ASSETS = '/personal/panda/ui/'");
    expect(result.code).toContain("image = '/personal/panda/ui/room.svg'");
    expect(result.code).toContain("logo = '/personal/logo/logo-red.png'");
    expect(result.code).toContain("icon = '/personal/pwa-192x192.png'");
  });

  it('앱 아이콘·학생 기본 프로필·온보딩 자산은 학생 범위로 옮긴다', () => {
    const result = transform("const app = '/icons/app/home.svg'; const avatar = '/icons/student-avatar/male.svg'; const onboarding = '/icons/onboarding/calendar.svg';", 'C:/project/pwa/src/components/StudentPreview.jsx');
    expect(result.code).toContain("'/personal/icons/app/home.svg'");
    expect(result.code).toContain("'/personal/icons/student-avatar/male.svg'");
    expect(result.code).toContain("'/personal/icons/onboarding/calendar.svg'");
  });

  it('CSS 배경 이미지와 폰트도 학생 범위를 사용하고 외부 이미지는 유지한다', () => {
    const source = `.preview{background:url(/panda/ui/room.svg)}.icon{mask:url("/icons/app/home.svg")}@font-face{src:url('/fonts/PretendardVariable.woff2')}.remote{background:url(https://example.test/photo.png)}`;
    const result = transform(source, 'C:/project/pwa/src/pages/StudentPreview.css');
    expect(result.code).toContain('url(/personal/panda/ui/room.svg)');
    expect(result.code).toContain('url("/personal/icons/app/home.svg")');
    expect(result.code).toContain("url('/personal/fonts/PretendardVariable.woff2')");
    expect(result.code).toContain('url(https://example.test/photo.png)');
  });

  it('일반 PWA에는 학생 자산 치환 플러그인을 적용하지 않는다', () => {
    expect(createViteConfig({ mode: 'production' }).plugins.some(plugin => plugin.name === 'student-app-security-and-assets')).toBe(false);
  });
});
