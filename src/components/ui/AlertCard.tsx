import Link from 'next/link';

/**
 * A card that says «something needs you»: a coloured edge and title, a few lines, and one plain button to the screen that fixes
 * it. `bad` = red (money or stock off), `warn` = amber (waiting). One look for every alert, instead of colours typed per page.
 */
export function AlertCard({
  label,
  title,
  tone = 'bad',
  href,
  action,
  children,
}: {
  label: string;
  title: React.ReactNode;
  tone?: 'bad' | 'warn';
  href?: string;
  action?: string;
  children?: React.ReactNode;
}) {
  return (
    <section className={`card card-alert card-alert-${tone}`} role="alert" aria-label={label}>
      <h2>{title}</h2>
      {children}
      {href && action && (
        <div className="btn-row">
          <Link className="btn" href={href}>{action}</Link>
        </div>
      )}
    </section>
  );
}
