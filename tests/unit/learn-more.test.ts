import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, NAV_ITEMS, visibleNav } from '@/core/layout/registry';
import { EVERY_DAY, QUESTIONS, SCREENS, SECTIONS, THE_ROAD, WHAT_IT_IS, WORDS } from '@/core/learn/guide';

/** «تعرّف أكتر» explains the WHOLE system: a screen or a section added to the menu without its explanation fails here. */
describe('«تعرّف أكتر»', () => {
  const others = NAV_ITEMS.filter((n) => n.id !== 'learn');

  it('explains every screen of the menu, and nothing that is not in it', () => {
    expect(others.filter((n) => !SCREENS[n.id]).map((n) => n.id)).toEqual([]);
    const ids = new Set(others.map((n) => n.id));
    expect(Object.keys(SCREENS).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('explains every section of the menu, and nothing that is not in it', () => {
    const keys = NAV_GROUPS.map((g) => g.key).filter((k) => k !== 'learn');
    expect(Object.keys(SECTIONS).sort()).toEqual([...keys].sort());
  });

  it('the day’s lines open screens that exist', () => {
    const ids = new Set(NAV_ITEMS.map((n) => n.id));
    for (const d of EVERY_DAY) expect(ids.has(d.id), d.id).toBe(true);
  });

  it('everyone signed in may open it', () => {
    expect(visibleNav(new Set()).some((n) => n.href === '/learn')).toBe(true);
  });

  it('is written in Arabic only, like every screen', () => {
    const all = [...WHAT_IT_IS, ...THE_ROAD.flatMap((s) => [s.title, s.text]), ...EVERY_DAY.map((d) => d.text), ...Object.values(SECTIONS), ...Object.values(SCREENS), ...WORDS.flatMap((w) => [w.word, w.text]), ...QUESTIONS.flatMap((x) => [x.q, x.a])];
    expect(all.filter((t) => /[A-Za-z]/.test(t))).toEqual([]);
  });
});
