import { useId, useRef } from 'react';
import { cn } from '@/lib/utils';

export default function InlineTabs({ tabs, value, onChange, ariaLabel = '목록 구분', className }) {
  const id = useId();
  const refs = useRef([]);
  const move = (event, index) => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    onChange(tabs[next].value);
    refs.current[next]?.focus();
  };
  return <div role="tablist" aria-label={ariaLabel} className={cn('app-inline-tabs', className)}>
    {tabs.map((tab, index) => <button key={tab.value} type="button" role="tab" id={`${id}-${index}`}
      ref={node => { refs.current[index] = node; }} aria-selected={value === tab.value}
      tabIndex={value === tab.value ? 0 : -1} onKeyDown={event => move(event, index)} onClick={() => onChange(tab.value)}>
      <span>{tab.label}{tab.count != null && ` ${tab.count}`}</span>
    </button>)}
  </div>;
}
