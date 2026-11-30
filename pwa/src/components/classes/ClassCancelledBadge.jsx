import { XCircleIcon } from '@phosphor-icons/react';
import Badge from '../ui/Badge.jsx';
import { BG_CARD, TEXT_SECONDARY } from '../../constants/theme.js';

export default function ClassCancelledBadge() {
  return <Badge
    label={<span className="inline-flex items-center gap-1 align-middle"><XCircleIcon size={16} weight="bold" aria-hidden />취소</span>}
    bg={TEXT_SECONDARY}
    text={BG_CARD}
    style={{ fontSize: 13, lineHeight: '20px', padding: '3px 8px', flexShrink: 0 }}
  />;
}
