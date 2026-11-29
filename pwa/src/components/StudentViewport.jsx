import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { BG_CARD } from '../constants/theme.js';
import IOSStandaloneTopSampler from './IOSStandaloneTopSampler.jsx';
import './StudentViewport.css';

const StudentChromeContext = createContext(null);

// The selected tab is local state, so the route alone cannot choose the top colour.
export function useStudentChromeColor(color) {
  const setColor = useContext(StudentChromeContext);
  useLayoutEffect(() => {
    if (!setColor) return undefined;
    setColor(color);
    return () => setColor(null);
  }, [color, setColor]);
}

function replaceBackground(element, color) {
  const value = element.style.getPropertyValue('background-color');
  const priority = element.style.getPropertyPriority('background-color');
  element.style.setProperty('background-color', color);
  return () => {
    if (value) element.style.setProperty('background-color', value, priority);
    else element.style.removeProperty('background-color');
  };
}

export default function StudentViewport({ children, surface = BG_CARD, disabled = false }) {
  const [pageColor, setPageColor] = useState(null);
  const color = pageColor ?? surface;
  useLayoutEffect(() => {
    if (disabled) return undefined;
    const restoreHtml = replaceBackground(document.documentElement, color);
    const restoreBody = replaceBackground(document.body, color);
    let theme = document.querySelector('meta[name="theme-color"]');
    const created = !theme;
    if (!theme) {
      theme = document.createElement('meta');
      theme.name = 'theme-color';
      document.head.appendChild(theme);
    }
    const previousTheme = theme.getAttribute('content');
    theme.setAttribute('content', color);
    return () => {
      restoreHtml();
      restoreBody();
      if (created) theme.remove();
      else if (previousTheme === null) theme.removeAttribute('content');
      else theme.setAttribute('content', previousTheme);
    };
  }, [color, disabled]);

  // Keep the same subtree for auth/route state. The game owns its viewport,
  // so its wrapper must not create a box, inset or fixed containing block.
  return <StudentChromeContext.Provider value={setPageColor}>
    <div className={disabled ? 'student-viewport--passthrough' : 'student-viewport'}
      data-standalone={!disabled && window.navigator.standalone === true || undefined}
      style={disabled ? undefined : { '--student-top-color': color }}>
      {!disabled && <div className="student-viewport__top-edge" aria-hidden="true" />}
      <IOSStandaloneTopSampler color={color} disabled={disabled} />
      {children}
    </div>
  </StudentChromeContext.Provider>;
}
