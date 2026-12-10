import { useState } from 'react';
import { hasSeenPandaUpdate, markPandaUpdateSeen, pandaUpdateNoticeKey } from '../utils/pandaUpdateNotice.js';

export default function usePandaUpdateNotice(studentToken, version) {
  const [dismissedKeys, setDismissedKeys] = useState(() => new Set());
  const key = pandaUpdateNoticeKey(studentToken, version);
  const pending = Boolean(studentToken) && !dismissedKeys.has(key) && !hasSeenPandaUpdate(studentToken, version);

  const dismiss = () => {
    if (!studentToken) return;
    markPandaUpdateSeen(studentToken, version);
    setDismissedKeys(previous => new Set(previous).add(key));
  };

  return { pending, dismiss };
}
