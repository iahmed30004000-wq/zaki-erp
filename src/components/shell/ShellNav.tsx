'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { logout } from '@/app/(auth)/login/actions';
import { SIDE_COOKIE, currentHref, jumpMatches, moreSections, parentLine } from '@/core/layout/more';

export interface NavEntry {
  id: string;
  href: string;
  label: string;
  short?: string;
  icon: string;
  group: string;
}

/** A kind of decision that waits for this person: its words, how many, and where it is taken. */
export interface WaitingEntry {
  id: string;
  label: string;
  count: number;
  href: string;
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

/** Remembered by this browser for a year; it holds the word «mini» or «full» and nothing else. */
function keepFold(mini: boolean) {
  document.cookie = `${SIDE_COOKIE}=${mini ? 'mini' : 'full'}; path=/; max-age=31536000; samesite=lax`;
}

/** The bell: how many decisions wait for this person, and a press lists them. Closes on a press elsewhere, on Escape, and on moving. */
function Bell({ waiting }: { waiting: WaitingEntry[] }) {
  const path = usePathname();
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === path;
  const total = waiting.reduce((n, w) => n + w.count, 0);
  return (
    <div
      className="bell"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpenAt(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpenAt(null);
      }}
    >
      <button type="button" className="iconbtn" aria-expanded={open} aria-label={total > 0 ? `ناطر قرارك: ${total}` : 'ناطر قرارك: ولا شي'} onClick={() => setOpenAt(open ? null : path)}>
        {/* the kit has no bell, and its «alert» is a warning sign: nothing here is broken */}
        <svg className="ico bell-ico" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
          <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 7.5H4C4 15.5 6 14 6 9Z" />
          <path d="M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {total > 0 && <i className="bell-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="bell-pop">
          <b>ناطر قرارك</b>
          {waiting.length === 0 ? (
            <p className="note" role="status">كل شي محسوم، ما في شي ناطرك.</p>
          ) : (
            waiting.map((w) => (
              <Link key={w.id} href={w.href} onClick={() => setOpenAt(null)}>
                <span className="grow">{w.label}</span>
                <span className="count">{w.count}</span>
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Desktop: one menu beside every screen (1/1, the look the owner chose). Its sections are in two parts — the daily work, then
 * «الإعدادات» — and a press opens a section's screens under it, in place. The open section is the one of the screen you are on, until you
 * press another; moving to any screen opens that screen's section again. A section of one screen is a plain link. It folds to its
 * pictures (kept in this browser), and pressing a section there unfolds it. One line is «here»: the longest address that matches the page.
 */
export function SideMenu({ items, groups, badges, who, startMini }: {
  items: NavEntry[];
  groups: { key: string; label: string; icon?: string; setup?: boolean }[];
  /** What waits on a line, by its id. */
  badges: Record<string, number>;
  who: { name: string; role: string };
  startMini: boolean;
}) {
  const path = usePathname();
  const [mini, setMini] = useState(startMini);
  const fold = (v: boolean) => {
    setMini(v);
    keepFold(v);
  };
  const here = currentHref(path, items.map((i) => i.href));
  const hereGroup = items.find((i) => i.href === here)?.group;
  const shown = groups.filter((g) => items.some((i) => i.group === g.key));
  // a pressed section belongs to the screen it was pressed on; «» = closed by hand
  const [picked, setPicked] = useState<{ key: string; at: string } | null>(null);
  const open = picked?.at === path ? picked.key : hereGroup;
  const firstSetup = shown.find((g) => g.setup)?.key;
  return (
    <aside className="side" aria-label="القائمة" data-mini={mini ? 'true' : undefined}>
      <div className="side-top">
        <span className="brand-mark" aria-hidden="true">إ</span>
        <span className="side-name"><b>الإدارة العامة</b><small>المخزون والمال</small></span>
      </div>
      <nav className="siderail" aria-label="الأقسام">
        {shown.map((g) => {
          const lines = items.filter((i) => i.group === g.key);
          const waits = lines.reduce((n, i) => n + (badges[i.id] ?? 0), 0);
          const isOpen = g.key === open && !mini;
          const mark = { 'data-here': g.key === hereGroup ? 'true' : undefined, title: mini ? g.label : undefined };
          const inside = (
            <>
              <Icon name={g.icon ?? lines[0].icon} />
              <span className="grow">{g.label}</span>
              {waits > 0 && !isOpen && <span className="count">{waits}</span>}
            </>
          );
          return (
            <div key={g.key} className="side-sec">
              {g.key === firstSetup && <h2 className="side-label"><span>الإعدادات</span></h2>}
              {lines.length === 1 ? (
                <Link href={lines[0].href} className="railbtn" {...mark} aria-current={lines[0].href === here ? 'page' : undefined}>{inside}</Link>
              ) : (
                <button
                  type="button"
                  className="railbtn"
                  {...mark}
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? 'side-panel' : undefined}
                  onClick={() => {
                    if (mini) fold(false);
                    setPicked({ key: isOpen ? '' : g.key, at: path });
                  }}
                >
                  {inside}
                  <Icon name="chevron-down" className="ico turn" />
                </button>
              )}
              {isOpen && lines.length > 1 && (
                <nav className="panel" id="side-panel" aria-label={g.label}>
                  {lines.map((i) => (
                    <Link key={i.id} href={i.href} className="navitem" aria-current={i.href === here ? 'page' : undefined}>
                      <span className="grow">{i.label}</span>
                      {badges[i.id] > 0 && <span className="count">{badges[i.id]}</span>}
                    </Link>
                  ))}
                </nav>
              )}
            </div>
          );
        })}
      </nav>
      <div className="side-foot">
        <span className="avatar avatar-sm" aria-hidden="true">{who.name.trim().charAt(0)}</span>
        <span className="side-name"><b>{who.name}</b><small>{who.role}</small></span>
        <form action={logout}>
          <button className="iconbtn" type="submit" aria-label="اخرج" title="اخرج"><Icon name="lock" /></button>
        </form>
        <button className="iconbtn" type="button" aria-expanded={!mini} aria-label={mini ? 'كبّر القائمة' : 'صغّر القائمة'} title={mini ? 'كبّر القائمة' : 'صغّر القائمة'} onClick={() => fold(!mini)}>
          <Icon name={mini ? 'chevron-left' : 'chevron-right'} />
        </button>
      </div>
    </aside>
  );
}

/**
 * Desktop: the bar above every screen — where you are (group / screen), «روح لشاشة…» to jump to any screen you may open, and the
 * bell. Hidden on the phone, which has its own top bar.
 */
export function DeskBar({ all, groups, waiting }: { all: NavEntry[]; groups: { key: string; label: string }[]; waiting: WaitingEntry[] }) {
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
  // Ctrl+K (⌘K) puts the cursor in «روح لشاشة…» from anywhere (04-ui §3), and so does «/» unless the person is typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]');
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing;
      if (slash || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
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
        {group && group.label !== here?.label && <span className="sep" aria-hidden="true">/</span>}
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
        <kbd aria-hidden="true">/</kbd>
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
      <Bell waiting={waiting} />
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
  waiting,
}: {
  bottom: NavEntry[];
  all: NavEntry[];
  groups: { key: string; label: string }[];
  pinned: string[];
  who: { name: string; role: string };
  waiting: WaitingEntry[];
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
        <Bell waiting={waiting} />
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
