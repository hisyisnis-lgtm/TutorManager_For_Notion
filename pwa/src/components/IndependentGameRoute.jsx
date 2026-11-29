import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { claimGameNavigation, readIndependentGameTarget } from '../utils/independentGameRoute.js';

export default function IndependentGameRoute({ service, fallback, children }) {
  const location = useLocation();
  const [checkedRoute, setCheckedRoute] = useState(null);
  const routeKey = service + location.pathname + location.search + location.hash;
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    readIndependentGameTarget(service, window.location, { signal: controller.signal }).then(target => {
      if (!active) return;
      let canNavigate = false;
      try { canNavigate = !!target && claimGameNavigation(target, window.sessionStorage); } catch { /* Storage can be denied by the browser. */ }
      if (canNavigate) {
        window.location.replace(target);
        return;
      }
      setCheckedRoute(routeKey);
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [routeKey, service]);
  return checkedRoute === routeKey ? children : fallback;
}
