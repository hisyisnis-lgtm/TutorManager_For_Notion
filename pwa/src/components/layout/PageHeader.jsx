import { useNavigate } from 'react-router-dom';
import { CaretLeftIcon } from '@phosphor-icons/react';
import { BG_APP, TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

export default function PageHeader({ title, back = true, onBack, action }) {
  const navigate = useNavigate();
  return <header className="app-page-header" style={{ background: BG_APP }}>
    <div className="app-page-header-inner">
      <div className="app-page-header-side">
        {back && <button type="button" aria-label="뒤로가기" onClick={() => onBack ? onBack() : navigate(-1)}
          className="flex h-11 w-11 items-center justify-center rounded-xl" style={{ color: TEXT_SECONDARY }}>
          <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
        </button>}
      </div>
      <h1 className="min-w-0 truncate text-center text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{title}</h1>
      <div className="app-page-header-side justify-end">{action}</div>
    </div>
  </header>;
}
