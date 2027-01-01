// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoverFlow } from '@/components/ui/CoverFlow';
import { CreatableSelect, type Option } from '@/components/ui/CreatableSelect';
import { Explain } from '@/components/ui/Explain';
import { Money } from '@/components/ui/Money';
import { Viewable, ViewSwitch } from '@/components/ui/ViewSwitch';

afterEach(cleanup);

function stubMatchMedia(reduced: boolean) {
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  stubMatchMedia(false);
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  globalThis.fetch = vi.fn(async () => new Response('{}')) as unknown as typeof fetch;
});

describe('Money', () => {
  it('groups by string and keeps the currency beside it', () => {
    render(<Money amount="12500" currency="دولار" />);
    expect(screen.getByText('12,500.00')).toBeTruthy();
    expect(screen.getByText('دولار')).toBeTruthy();
  });
});

describe('Explain «كيف انحسب؟»', () => {
  it('opens the steps in a sheet and closes on Escape', async () => {
    render(<Explain steps={['خد سعر الدفعة', 'اقسمه على القطع']} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'كيف انحسب؟' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('اقسمه على القطع')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('CreatableSelect: add a name that does not exist without leaving the form', () => {
  function Harness({ onCreate }: { onCreate: (n: string, e?: Record<string, string>) => Promise<Option> }) {
    const [options, setOptions] = useState<Option[]>([{ id: '1', label: 'لتر' }]);
    const [value, setValue] = useState<string | null>(null);
    return (
      <>
        <CreatableSelect label="الوحدة" options={options} value={value} onChange={setValue} onCreate={async (n, e) => { const row = await onCreate(n, e); setOptions((o) => [...o, row]); return row; }} />
        <output data-testid="picked">{value ?? '—'}</output>
      </>
    );
  }

  it('picks an existing row', async () => {
    render(<Harness onCreate={async () => ({ id: 'x', label: 'x' })} />);
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'لتر' }));
    expect(screen.getByTestId('picked').textContent).toBe('1');
  });

  it('typing a new name offers «+ جديد: <الاسم>», creates it and comes back with the new row selected', async () => {
    const onCreate = vi.fn(async (name: string) => ({ id: 'new-1', label: name }));
    render(<Harness onCreate={onCreate} />);
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.type(screen.getByRole('combobox'), 'علبة');
    await userEvent.click(screen.getByRole('button', { name: '+ جديد: علبة' }));
    await waitFor(() => expect(screen.getByTestId('picked').textContent).toBe('new-1'));
    expect(onCreate).toHaveBeenCalledWith('علبة', undefined);
  });

  it('an exact existing name offers no «+ جديد»', async () => {
    render(<Harness onCreate={async () => ({ id: 'x', label: 'x' })} />);
    await userEvent.type(screen.getByRole('combobox'), 'لتر');
    expect(screen.queryByText(/\+ جديد/)).toBeNull();
  });
});

describe('ViewSwitch: عجلة · شبكة · قائمة, remembered per screen', () => {
  it('offers the three and tells the server which one was chosen for this screen', async () => {
    render(<ViewSwitch screen="stock/items" initial="grid" />);
    expect(screen.getByRole('button', { name: 'شبكة' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'قائمة' }));
    expect(screen.getByRole('button', { name: 'قائمة' }).getAttribute('aria-pressed')).toBe('true');
    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('/api/me/view');
    expect(JSON.parse(call[1].body)).toEqual({ screen: 'stock/items', view: 'list' });
  });

  it('Viewable puts the screen’s tools on the line of the view switch, and says how many there are when it has none', () => {
    const shared = { screen: 's', initial: 'list' as const, items: [{ id: 'a' }, { id: 'b' }], id: (i: { id: string }) => i.id, title: (i: { id: string }) => i.id, label: 'عناصر', card: () => null, row: () => null };
    const { container, rerender } = render(<Viewable {...shared} />);
    expect(container.querySelector('.tools')?.textContent).toContain('عناصر · 2');
    rerender(<Viewable {...shared} tools={<button type="button">فلاتر</button>} />);
    expect(container.querySelector('.tools')?.textContent).not.toContain('عناصر · 2');
    expect(container.querySelector('.tools > button')?.textContent).toBe('فلاتر');
  });

  it('Viewable draws the chosen view of the same items', async () => {
    const items = [{ id: 'a', n: 'أول' }, { id: 'b', n: 'ثاني' }];
    render(<Viewable screen="s" initial="list" items={items} id={(i) => i.id} title={(i) => i.n} label="عناصر" card={(i) => <b>{i.n} (بطاقة)</b>} row={(i) => <span>{i.n} (سطر)</span>} />);
    expect(screen.getByText('أول (سطر)')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'شبكة' }));
    expect(screen.getByText('أول (بطاقة)')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'عجلة' }));
    expect(screen.getByRole('region', { name: 'عناصر' })).toBeTruthy();
  });
});

describe('CoverFlow', () => {
  const card = (i: number) => <span>كرت {i}</span>;
  const title = (i: number) => `كرت ${i}`;

  it('draws only the nearest nine of a long list, and dots up to 24', () => {
    render(<CoverFlow count={100} card={card} title={title} label="عجلة" />);
    expect(document.querySelectorAll('.cf-card')).toHaveLength(9);
    expect(screen.getByText('1 من 100')).toBeTruthy(); // more than 24 cards: a counter instead of dots
    cleanup();
    render(<CoverFlow count={12} card={card} title={title} label="عجلة" />);
    expect(document.querySelectorAll('.cf-dots button')).toHaveLength(12);
  });

  it('the right arrow goes back and the left arrow goes forward (reading runs right to left); Enter opens the centre card', () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    vi.useFakeTimers();
    render(<CoverFlow count={5} card={card} title={title} label="عجلة" onSelect={onSelect} onOpen={onOpen} />);
    const frame = document.querySelector('.cf-frame') as HTMLElement;
    fireEvent.keyDown(frame, { key: 'ArrowLeft' });
    expect(onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(frame, { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(frame, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith(0);
    vi.useRealTimers();
  });

  it('every card says where it is: «اسم، 2 من 5»', () => {
    render(<CoverFlow count={5} card={card} title={title} label="عجلة" />);
    expect(screen.getByRole('group', { name: 'كرت 1، 2 من 5' })).toBeTruthy();
  });

  it('under reduced motion it is a plain snapping row with the same cards — no ring, no arrows, no 3D', () => {
    stubMatchMedia(true);
    const onOpen = vi.fn();
    render(<CoverFlow count={6} card={card} title={title} label="عجلة" onOpen={onOpen} />);
    expect(document.querySelector('.cf-frame')).toBeNull();
    expect(document.querySelector('.cf-flat')).not.toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    fireEvent.click(screen.getByRole('listitem', { name: 'كرت 2، 3 من 6' }));
    expect(onOpen).toHaveBeenCalledWith(2);
  });
});
