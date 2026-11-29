import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync, renameSync, existsSync, readdirSync, unlinkSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { localSiteApiPlugin } from './scripts/local-site-api.mjs';

const { version } = JSON.parse(readFileSync('./package.json', 'utf-8'));

// `vite build --mode game` = 성조게임 단독 앱 빌드(엔트리 game.html→main.game.jsx, dist-game).
// 통합 웹은 기존 그대로(index.html→main.jsx, dist). __GAME_APP__로 학생 조회 코드 등을 빌드별로 DCE.
export default defineConfig(({ mode, command }) => {
  const isStudentApp = mode === 'student';
  const isGameSite = mode === 'game-site';
  const isGameApp = mode === 'game' || isGameSite;
  const gameOutDir = isGameSite ? 'dist-game-site' : 'dist-game';
  const env = isGameSite ? loadEnv(mode, process.cwd(), 'VITE_') : {};
  const workerOrigin = isGameSite ? new URL(env.VITE_WORKER_URL).origin : '';
  const localApi = command === 'serve' ? loadEnv(mode, process.cwd(), 'DEV_SITE_API_') : {};
  return {
  base: isStudentApp ? '/personal/' : isGameSite ? '/game/tone/' : '/',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __GAME_APP__: JSON.stringify(isGameApp),
  },
  // shadcn 컴포넌트가 `@/lib/utils` 형태로 서로를 참조한다(공식 규약).
  // jsconfig.json에도 같은 매핑이 있어야 에디터 자동완성·경로 점프가 동작한다.
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // 운영 빌드에서 진단용 로그만 걷어낸다(minify 시 제거, dev 서버는 그대로 출력).
  // ⚠️ console.error/warn은 절대 넣지 말 것 — 사용자 기기에서 난 문제를 추적할 유일한 경로다.
  esbuild: {
    pure: ['console.log', 'console.table', 'console.group', 'console.groupEnd', 'console.debug'],
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      ...(isGameApp || isStudentApp
        ? { input: fileURLToPath(new URL(isStudentApp ? './student.html' : './game.html', import.meta.url)) }
        : {}),
      output: {
        // 단일 2MB 청크 방지 — 벤더를 분리해 앱 코드 변경 시 벤더 캐시가 유지되고,
        // 첫 방문(특히 게임 게스트 유입) 파싱 비용을 줄인다. ToneGamePage는 App.jsx에서
        // React.lazy로 분리되어 게임 코드는 게임 진입 시에만 로드된다.
        // 벤더를 둘로 쪼개면(antd/react) 상호 참조로 순환 청크가 생기므로 단일 vendor로.
        manualChunks(id) {
          // React/라우터만 공통 청크로 두고 화면 전용 라이브러리는 lazy 경계를 따른다.
          return /[\/]node_modules[\/](?:react|react-dom|scheduler|react-router|react-router-dom)[\/]/.test(id) ? 'vendor' : undefined;
        },
      },
    },
    ...(isGameApp || isStudentApp ? { outDir: isStudentApp ? 'dist-student' : gameOutDir } : {}),
    // 공식 사이트는 게임 미디어만 조립한다. PWA SW·라우팅·헤더를 사이트 루트에 복사하지 않는다.
    ...(isGameSite ? { copyPublicDir: false } : {}),
  },
  plugins: [
    ...(command === 'serve' ? [localSiteApiPlugin({ target: localApi.DEV_SITE_API_ORIGIN })] : []),
    react(),
    ...(isStudentApp ? [{
      name: 'student-app-security-and-assets',
      transform(code, id) {
        const sourcePath = id.replaceAll('\\', '/');
        // API의 /panda/action은 요청 경로이므로 정적 자산 base 치환에서 제외한다.
        if (!sourcePath.includes('/src/') || sourcePath.includes('/src/api/')) return null;
        const assetUrl = value => value.replace(/(url\(\s*["']?)\/(panda|logo|fonts|icons)\//g, '$1/personal/$2/');
        if (/\.css(?:\?|$)/.test(id)) return { code: assetUrl(code), map: null };
        if (!/\.[jt]sx?(?:\?|$)/.test(id)) return null;
        return { code: assetUrl(code.replace(/(["'`])\/(panda|logo|fonts|icons)\//g, '$1/personal/$2/')
          .replace(/(["'`])\/(pwa-[^"'`]+\.png|maskable-icon-[^"'`]+\.png)/g, '$1/personal/$2')), map: null };
      },
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: {
          'http-equiv': 'content-security-policy',
          content: ["default-src 'self'", "base-uri 'none'", "object-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "style-src-attr 'unsafe-inline'", "font-src 'self' https://cdn.jsdelivr.net", "img-src 'self' data: blob: https:", "media-src 'self' blob: https:", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "form-action 'self'"].join('; '),
        }, injectTo: 'head-prepend' }];
      },
      closeBundle() {
        const from = path.resolve('dist-student/student.html');
        if (existsSync(from)) renameSync(from, path.resolve('dist-student/index.html'));
      },
    }] : []),
    ...(isGameSite ? [{
      name: 'game-site-security',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: {
          'http-equiv': 'content-security-policy',
          content: ["default-src 'self'", "base-uri 'none'", "object-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "style-src-attr 'unsafe-inline'", "font-src 'self' https://cdn.jsdelivr.net", "img-src 'self' data: blob:", "media-src 'self' blob: data:", `connect-src 'self' ${workerOrigin}`, "form-action 'self'"].join('; '),
        }, injectTo: 'head-prepend' }];
      },
    }] : []),
    // 게임 단독 앱은 서비스워커/PWA manifest를 쓰지 않는다(Capacitor 네이티브 래핑 대상).
    // 대신 빌드 산출물의 game.html을 index.html로 바꾼다 — Capacitor는 webDir 루트에 index.html을 요구.
    ...(isGameApp ? [{
      name: 'game-html-as-index',
      closeBundle() {
        const dir = path.resolve(gameOutDir);
        // Capacitor는 webDir 루트에 index.html을 요구 → 게임 엔트리(game.html)를 index.html로.
        const from = path.join(dir, 'game.html');
        if (existsSync(from)) renameSync(from, path.join(dir, 'index.html'));
        // public/의 정적 SEO 페이지(intro/pricing/group-class.html 등)가 모든 빌드에 복사되므로,
        // 게임 단독 앱 산출물에선 index.html만 남기고 제거(앱은 MemoryRouter라 이들을 열지 않음).
        for (const f of readdirSync(dir)) {
          if (f.endsWith('.html') && f !== 'index.html') unlinkSync(path.join(dir, f));
        }
      },
    }] : [VitePWA({
      registerType: 'prompt',
      ...(isStudentApp ? { scope: '/personal/', base: '/personal/',
        manifest: {
          id: '/personal/', name: '하늘하늘중국어 학생 앱', short_name: '하늘하늘 학생 앱',
          description: '내 수업과 숙제를 확인하는 학생 앱', display: 'standalone', lang: 'ko',
          theme_color: '#7f0005', background_color: '#f9fafb', start_url: '/personal/', scope: '/personal/',
          icons: [
            { src: '/personal/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: '/personal/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            { src: '/personal/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      } : { manifest: false }),
      includeAssets: ['symbol-red.png', 'icon.svg', 'apple-touch-icon-180x180.png', 'pwa-*.png', 'maskable-icon-512x512.png'],
      // iOS Safari PWA가 manifest의 start_url을 자기 마음대로 해석(hash·query 제거, '.'을 root로)해
      // 학생 토큰을 잃어버리는 문제 때문에 manifest 자동 주입 자체를 비활성화한다.
      // 대신 pwa/public/manifest.webmanifest를 정적 파일로 두고, index.html의 inline script가
      // 학생 path가 아닐 때만 <link rel="manifest"> 태그를 동적으로 추가한다.
      // 학생 path에서는 manifest 자체가 없으므로 iOS가 "홈 화면에 추가" 시 현재 페이지 URL을 그대로 박는다.
      workbox: {
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg}', 'fonts/*.woff2'],
        // 외부 소개 페이지와 개별 공유용 수강료 안내는 일반 앱 설치 때 미리 내려받지 않는다.
        globIgnores: ['intro.html', 'pricing.html', 'group-class.html', 'assets/PricingPage-*.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          /^\/(intro|pricing|group-class|bootcamp|consent)(?:\/|\.html)?$/,
          // 구 학생 주소는 네트워크의 최신 이동 경로를 사용한다. 학생 전용 SW는 자체 화면을 제공한다.
          ...(!isStudentApp ? [/^\/(?:personal|student)(?!\/[^/]+\/game\/tone\/?$)(?:\/|$)/] : []),
        ],
        runtimeCaching: [
          {
            // Cloudflare Worker API는 항상 네트워크에서 가져옴 (최신 데이터)
            urlPattern: /^https:\/\/.*\.workers\.dev\/.*/,
            handler: 'NetworkOnly',
          },
          {
            // Pretendard 폰트는 캐시
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts-cache',
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
        ...(isStudentApp ? {
          cacheId: 'hanul-student-app',
          globPatterns: ['assets/**/*.{js,css,woff,woff2}', 'fonts/*.woff2', 'icons/app/*.svg', 'icons/student-avatar/*.svg', 'icons/onboarding/*.{svg,png}', 'panda/**/*.{png,svg,webp}', 'logo/**/*.{png,svg}', 'pwa-*.png', 'maskable-icon-512x512.png', 'favicon.png', 'apple-touch-icon-180x180.png'],
          // 회원 문서와 API 응답은 SW에도 보관하지 않는다.
          navigateFallback: undefined,
          navigateFallbackDenylist: [],
          runtimeCaching: [{
            urlPattern: ({ url, request }) => request.mode === 'navigate' || url.pathname.startsWith('/api/site/'),
            handler: 'NetworkOnly',
          }],
        } : {}),
      },
    })]),
  ],
  };
});
