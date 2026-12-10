/** An icon from the vendored kit's sprite (served from /zaki-ui/icons.svg). Decorative: the button around it carries the label. */
export function Icon({ name, className = 'ico' }: { name: string; className?: string }) {
  return (
    <svg className={className} aria-hidden="true" focusable="false" viewBox="0 0 24 24">
      <use href={`/zaki-ui/icons.svg#zk-${name}`} />
    </svg>
  );
}
