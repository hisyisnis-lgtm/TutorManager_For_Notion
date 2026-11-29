import { BG_APP } from '../constants/theme.js';
import './IOSStandaloneTopSampler.css';

// Compatibility sampling surface, not a visible header. WebKit ignores thin
// borders (<=10px); text clipping keeps this empty 11px surface from painting.
export default function IOSStandaloneTopSampler({ color = BG_APP, disabled = false }) {
  if (disabled) return null;
  return <div className="ios-standalone-top-sampler" aria-hidden="true"
    data-ios-standalone={window.navigator.standalone === true || undefined}
    style={{ backgroundColor: color }} />;
}
