/** Approved Figma vectors stored locally, with the shared navigation slot. */
export default function AppIcon({ name, active = false, size = 28, tone, className, style }) {
  const filename = ['bell', 'settings'].includes(name) ? name : `${name}-${active ? 'active' : 'inactive'}`;
  return <img src={`${import.meta.env.BASE_URL}icons/app/${filename}.svg`} width={size} height={size} alt="" aria-hidden="true"
    className={className} style={{ display: 'block', flexShrink: 0,
      ...(tone === 'light' ? { filter: 'brightness(0) invert(1)' } : {}),
      ...(tone === 'muted' ? { filter: 'brightness(0)', opacity: 0.65 } : {}), ...style }} />;
}
