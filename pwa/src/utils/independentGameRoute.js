const PATHS = Object.freeze({ attic: '/game/tone', finder: '/game/tone-finder' });
const ATTEMPT_KEY = 'service_route_attempt_v1';
const RETRY_MS = 30_000;

// Never change the origin or a pending OAuth callback's exact redirect path.
export function independentGameTarget(service, metadata, location) {
  const path = PATHS[service];
  const entry = metadata?.schema === 1 && metadata.services?.[service];
  if (!path || entry?.enabled !== true || entry.path !== path) return null;
  const samePath = location.pathname === path || location.pathname === path + '/';
  const studentPath = service === 'attic' && /^\/personal\/[^/]+\/game\/tone\/?$/.test(location.pathname);
  if (!samePath && !studentPath) return null;
  if (studentPath && decodeURIComponent(location.pathname.split('/')[2]) === 'preview') return null;
  if (!samePath && /(?:^#|[&?])(?:token|login_code|login_tx)=/.test(location.hash)) return null;
  return (samePath ? location.pathname : path) + (location.search || '') + (location.hash || '');
}

export async function readIndependentGameTarget(service, location, { fetcher = fetch, signal } = {}) {
  try {
    const response = await fetcher('/_apps/routes.json', { cache: 'no-store', credentials: 'omit', signal });
    if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) return null;
    return independentGameTarget(service, await response.json(), location);
  } catch { return null; }
}

// An old service worker may still return the academic shell once. Bound that reload
// without touching game records or the provider's pending login transaction.
export function claimGameNavigation(target, storage, now = Date.now()) {
  target = target.split(/[?#]/)[0];
  try {
    const previous = JSON.parse(storage.getItem(ATTEMPT_KEY) || 'null');
    if (previous?.target === target && Number.isFinite(previous.at) && now - previous.at < RETRY_MS) return false;
    storage.setItem(ATTEMPT_KEY, JSON.stringify({ target, at: now }));
    return true;
  } catch { return false; }
}
