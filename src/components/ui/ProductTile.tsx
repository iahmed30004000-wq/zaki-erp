/**
 * The picture slot of a product. Items carry no photo yet, so the tile is the first letter on a soft colour that is the same every
 * time for the same name (a hash of the name, never a business value). Decorative: the name next to it is the label.
 */
function hueOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return h;
}

export function ProductTile({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const first = [...name.trim()][0] ?? '·';
  return (
    <span className={`ptile ptile-${size}`} aria-hidden="true" style={{ ['--hue' as string]: String(hueOf(name)) }}>
      {first}
    </span>
  );
}
