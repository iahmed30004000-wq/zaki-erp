'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { logout } from '@/app/(auth)/login/actions';
import { currentHref, jumpMatches, moreSections, parentLine } from '@/core/layout/more';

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

/**
 * Desktop: a narrow rail of sections, and beside it the open section's screens (29/12 «شكل جديد»: the long list became two steps).
 * The open section is the one of the screen you are on, until you press another; moving to any screen opens that screen's section
 * again. A section of one screen (الرئيسية, التحليلات) is a plain link on the rail, with no panel. One line is «here»: the longest
 * address that matches the page.
 */
export function SideMenu({ items, groups }: { items: NavEntry[]; groups: { key: string; label: string; icon?: string }[] }) {
  const path = usePathname();
  const here = currentHref(path, items.map((i) => i.href));
  const hereGroup = items.find((i) => i.href === here)?.group;
  const shown = groups.filter((g) => items.some((i) => i.group === g.key));
  // a pressed section belongs to the screen it was pressed on
  const [picked, setPicked] = useState({ key: '', at: path });
  // a page in no section (an inner page whose line is hidden): nothing is open until a section is pressed
  const open = (picked.at === path && picked.key) || hereGroup;
  const mine = items.filter((i) => i.group === open);
  const openLabel = groups.find((g) => g.key === open)?.label ?? '';
  return (
    <aside className="side" aria-label="القائمة">
      <nav className="siderail" aria-label="الأقسام">
        <span className="brand-mark" aria-hidden="true">إ</span>
        {shown.map((g) => {
          const lines = items.filter((i) => i.group === g.key);
          const icon = <Icon name={g.icon ?? lines[0].icon} />;
          const mark = { 'data-on': g.key === open ? 'true' : undefined, 'data-here': g.key === hereGroup ? 'true' : undefined };
          return lines.length === 1 ? (
            <Link key={g.key} href={lines[0].href} className="railbtn" {...mark} aria-current={lines[0].href === here ? 'page' : undefined}>
              {icon}
              <span>{g.label}</span>
            </Link>
          ) : (
            <button
              key={g.key}
              type="button"
              className="railbtn"
              {...mark}
              aria-expanded={g.key === open}
              aria-controls={g.key === open ? 'side-panel' : undefined}
              onClick={(e) => {
                setPicked({ key: g.key, at: path });
                // pressed from the keyboard: the panel comes after the whole rail, so take the person to its first screen
                if (e.detail === 0) requestAnimationFrame(() => document.querySelector<HTMLElement>('#side-panel .navitem')?.focus());
              }}
            >
              {icon}
              <span>{g.label}</span>
            </button>
          );
        })}
        <form action={logout} className="rail-end">
          <button className="railbtn" type="submit"><Icon name="lock" /><span>اخرج</span></button>
        </form>
      </nav>
      {mine.length > 1 && (
        <nav className="panel" id="side-panel" aria-label={openLabel}>
          <div className="panel-head">{openLabel}</div>
          {mine.map((i) => (
            <Link key={i.id} href={i.href} className="navitem" aria-current={i.href === here ? 'page' : undefined}>
              <Icon name={i.icon} /> <span className="grow">{i.label}</span>
            </Link>
          ))}
        </nav>
      )}
    </aside>
  );
}

/**
 * Desktop: the bar above every screen — where you are (group › screen), «روح لشاشة…» to jump to any screen you may open, and
 * who is signed in. Hidden on the phone, which has its own top bar.
 */
export function DeskBar({ all, groups, who }: { all: NavEntry[]; groups: { key: string; label: string }[]; who: { name: string; role: string } }) {
  const path = usePathname();
  const router = useRouter();
  const box = useRef<HTMLInputElement>(null);
  // what was typed belongs to the screen it was typed on: moving to another screen (by any way) closes the list
  const [typed, setTyped] = useState({ q: '', at: path });
  const q = typed.at === path ? typed.q : '';
  const setQ = (v: string) => setTyped({ q: v, at: path });
  const open = q.trim() !== '';
  const hereHref = currentHref(path, all.map((i) => i.href));
  const here = all.find((i) => i.href === hereHref);
  const group = groups.find((g) => g.key === here?.group);
  const hits = jumpMatches(all, q, groups);
  const go = (href: string) => {
    setQ('');
    router.push(href);
  };
  // Ctrl+K (⌘K) puts the cursor in «روح لشاشة…» from anywhere (04-ui §3)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        box.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <header className="deskbar">
      <div className="where">
        {group && group.label !== here?.label && <span className="note">{group.label}</span>}
        {group && group.label !== here?.label && <Icon name="chevron-left" />}
        <b>{here?.label ?? 'الإدارة العامة'}</b>
      </div>
      <div
        className="jump"
        role="search"
        onBlur={(e) => {
          // focus left the search and its list (a click elsewhere, Tab past the last result): close it
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setQ('');
        }}
      >
        <Icon name="search" />
        <label htmlFor="jump-q" className="sr-only">روح لشاشة</label>
        <input
          ref={box}
          id="jump-q"
          className="input"
          type="search"
          placeholder="روح لشاشة…"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && hits[0]) go(hits[0].href);
            if (e.key === 'Escape') setQ('');
          }}
          aria-controls={open && hits.length > 0 ? 'jump-list' : undefined}
        />
        {open && (
          <div className="jump-pop">
            {hits.length === 0 ? (
              <p className="note" role="status">ما في شاشة بهالاسم</p>
            ) : (
              <ul id="jump-list" className="jump-list">
                {hits.map((i) => (
                  <li key={i.id}>
                    <Link href={i.href} onClick={() => setQ('')}>
                      <Icon name={i.icon} /> <span className="grow">{i.label}</span>
                      <small className="note">{groups.find((g) => g.key === i.group)?.label}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="me">
        <span className="avatar" aria-hidden="true">{who.name.trim().charAt(0)}</span>
        <span className="who-line"><b>{who.name}</b><small className="note">{who.role}</small></span>
      </div>
    </header>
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
        <span className="brand-mark" aria-hidden="true">إ</span>
        <b className="grow ellipsis">{here?.label ?? 'الإدارة العامة'}</b>
        <span className="avatar avatar-sm" title={who.name}>
          <span aria-hidden="true">{who.name.trim().charAt(0)}</span>
          <span className="sr-only">{who.name}</span>
        </span>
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
