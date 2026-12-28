'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { logout } from '@/app/(auth)/login/actions';
import { currentHref, moreSections, parentLine } from '@/core/layout/more';

export interface NavEntry {
  id: string;
  href: string;
  label: string;
  short?: string;
  icon: string;
  group: string;
}

function LogoutForm() {
  return (
    <form action={logout}>
      <button className="btn btn-ghost" type="submit"><Icon name="lock" /> اخرج</button>
    </form>
  );
}

/** On an inner page (an item, an order, a transfer…): the way back to its line, above the page. Nothing on a line's own page. */
export function BackLink({ all }: { all: NavEntry[] }) {
  const path = usePathname();
  const up = parentLine(path, all);
  if (!up) return null;
  return (
    <nav className="backline" aria-label="مكانك">
      <Link href={up.href} className="btn btn-ghost">
        <Icon name="chevron-right" /> رجوع إلى {up.label}
      </Link>
    </nav>
  );
}

/** Desktop: the side menu, grouped. One line is «here»: the longest address that matches the page. */
export function SideMenu({ items, groups, who }: { items: NavEntry[]; groups: { key: string; label: string }[]; who: { name: string; role: string } }) {
  const path = usePathname();
  const here = currentHref(path, items.map((i) => i.href));
  return (
    <aside className="side" aria-label="القائمة">
      <div className="brand"><i>إ</i> الإدارة العامة</div>
      <nav>
        {groups.map((g) => {
          const mine = items.filter((i) => i.group === g.key);
          if (!mine.length) return null;
          return (
            <div key={g.key}>
              <div className="navgroup">{g.label}</div>
              {mine.map((i) => (
                <Link key={i.id} href={i.href} className="navitem" aria-current={i.href === here ? 'page' : undefined}>
                  <Icon name={i.icon} /> {i.label}
                </Link>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="who">
        <b>{who.name}</b>
        <small>{who.role}</small>
        <LogoutForm />
      </div>
    </aside>
  );
}

/**
 * Phone: a top bar with the screen's name, and the bottom bar — four screens the owner chose, and «المزيد».
 * «المزيد» holds everything else (`moreSections`): the pinned lines first, then the SAME groups as the side menu, a heading per
 * group — not one long flat list — and the screens already on the bottom bar left out.
 */
export function PhoneBars({
  bottom,
  all,
  groups,
  pinned,
  who,
}: {
  bottom: NavEntry[];
  all: NavEntry[];
  groups: { key: string; label: string }[];
  pinned: string[];
  who: { name: string; role: string };
}) {
  const path = usePathname();
  const [more, setMore] = useState(false);
  const bar = bottom.slice(0, 4);
  const hereHref = currentHref(path, all.map((i) => i.href));
  const here = all.find((i) => i.href === hereHref);
  return (
    <>
      <header className="topbar">
        <b>{here?.label ?? 'الإدارة العامة'}</b>
        <span className="note">{who.name}</span>
      </header>
      <nav className="bottombar" aria-label="الشاشات الأساسية">
        {bar.map((i) => (
          <Link key={i.id} href={i.href} aria-current={i.href === hereHref ? 'page' : undefined}>
            <Icon name={i.icon} />
            <span>{i.short ?? i.label}</span>
          </Link>
        ))}
        <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog">
          <Icon name="menu" />
          <span>المزيد</span>
        </button>
      </nav>
      {more && (
        <Sheet title="المزيد" onClose={() => setMore(false)}>
          {moreSections(all, bar, groups, pinned).map((sec) => (
            <div key={sec.key} className="moregroup" role="group" aria-labelledby={sec.label ? `more-${sec.key}` : undefined}>
              {sec.label && <h3 className="navgroup" id={`more-${sec.key}`}>{sec.label}</h3>}
              {sec.items.map((i) => (
                <Link key={i.id} href={i.href} className="rowitem" aria-current={i.href === hereHref ? 'page' : undefined} onClick={() => setMore(false)}>
                  <Icon name={i.icon} /> <span className="grow">{i.label}</span>
                </Link>
              ))}
            </div>
          ))}
          <div className="rowitem">
            <span className="grow"><b>{who.name}</b><br /><small className="muted">{who.role}</small></span>
            <LogoutForm />
          </div>
        </Sheet>
      )}
    </>
  );
}
