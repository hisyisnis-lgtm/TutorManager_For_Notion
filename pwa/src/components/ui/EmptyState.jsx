import { cloneElement, isValidElement } from 'react';
import { TrayIcon } from '@phosphor-icons/react';
import { BG_SECTION_ALT, TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

export default function EmptyState({ icon, title, description, action, className = '' }) {
  const glyph = isValidElement(icon)
    ? cloneElement(icon, { size: 22, weight: 'bold', 'aria-hidden': true, style: { ...icon.props.style, width: 22, height: 22, color: TEXT_SECONDARY } })
    : <TrayIcon size={22} weight="bold" aria-hidden="true" />;
  return <div className={`app-empty-state ${className}`}>
    <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full" style={{ background: BG_SECTION_ALT }}>{glyph}</div>
    {title && <p className="text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{title}</p>}
    {description && <p className="mt-1 whitespace-pre-wrap text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>;
}
