import { NavLink } from 'react-router-dom';
import AppIcon from '../ui/AppIcon.jsx';
import { BG_CARD, TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

const TABS = [
  { to: '/home', label: '홈', icon: 'house' },
  { to: '/students', label: '학생', icon: 'users' },
  { to: '/classes', label: '수업', icon: 'chat' },
  { to: '/homework', label: '숙제', icon: 'homework' },
  { to: '/payments', label: '결제', icon: 'credit-card' },
];

export default function BottomNav() {
  return <nav aria-label="주 메뉴" className="app-bottom-nav" style={{ background: BG_CARD }}>
    <div className="app-bottom-nav-items">
      {TABS.map(({ to, label, icon }) => <NavLink key={to} to={to} aria-label={label} className="app-bottom-nav-link"
        style={({ isActive }) => ({ color: isActive ? TEXT_PRIMARY : TEXT_SECONDARY })}>
        {({ isActive }) => <><AppIcon name={icon} active={isActive} /><span aria-hidden="true">{label}</span></>}
      </NavLink>)}
    </div>
  </nav>;
}
