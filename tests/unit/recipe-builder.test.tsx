// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecipeBuilder, type BuilderComponent, type BuilderState } from '@/components/screens/RecipeBuilder';
import { type BuilderLine, dropResult, insertIndex, insertLine, moveLine, removeAt } from '@/components/screens/recipe-dnd';

afterEach(cleanup);

describe('the pure rules of dropping', () => {
  const L = (id: string): BuilderLine => ({ materialItemId: id, qty: '', unitLabel: '' });
  it('a slot is found by the middle of the rows', () => {
    const rects = [{ top: 0, height: 40 }, { top: 50, height: 40 }, { top: 100, height: 40 }];
    expect([5, 25, 60, 80, 130, 500].map((y) => insertIndex(rects, y))).toEqual([0, 1, 1, 2, 3, 3]);
    expect(insertIndex([], 10)).toBe(0);
  });
  it('moving counts the slot before the line is lifted; dropping on its own place changes nothing', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(moveLine(ids, 0, 3)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveLine(ids, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveLine(ids, 1, 1)).toEqual(ids);
    expect(moveLine(ids, 1, 2)).toEqual(ids);
    expect(moveLine(ids, 0, 4)).toEqual(['b', 'c', 'd', 'a']);
    expect(moveLine(ids, 9, 0)).toEqual(ids);
  });
  it('insert and remove', () => {
    expect(insertLine(['a', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
    expect(insertLine(['a'], 'b', 99)).toEqual(['a', 'b']);
    expect(removeAt(['a', 'b', 'c'], 1)).toEqual(['a', 'c']);
  });
  it('what a drop means', () => {
    const lines = [L('a')];
    expect(dropResult({ kind: 'component', id: 'b' }, 'product', 1, lines)).toEqual({ type: 'add', id: 'b', at: 1 });
    expect(dropResult({ kind: 'component', id: 'a' }, 'product', 0, lines)).toEqual({ type: 'none' }); // already there
    expect(dropResult({ kind: 'component', id: 'b' }, 'list', 0, lines)).toEqual({ type: 'none' });
    expect(dropResult({ kind: 'line', id: 'a' }, 'product', 0, lines)).toEqual({ type: 'move', id: 'a', to: 0 });
    expect(dropResult({ kind: 'line', id: 'a' }, 'list', 0, lines)).toEqual({ type: 'remove', id: 'a' });
    expect(dropResult({ kind: 'line', id: 'a' }, 'remove', 0, lines)).toEqual({ type: 'remove', id: 'a' });
    expect(dropResult({ kind: 'line', id: 'a' }, null, 0, lines)).toEqual({ type: 'none' });
  });
});

/* ── the component, with a stand-in for where things are on the screen ── */

const COMPONENTS: BuilderComponent[] = [
  { id: 'bottle', name: 'عبوة', unitName: 'عدد', packs: [], referenced: true },
  { id: 'cap', name: 'غطا', unitName: 'عدد', packs: [], referenced: true },
  { id: 'label', name: 'ستيكر', unitName: 'عدد', packs: [], referenced: true },
  { id: 'carton', name: 'كرتونة شحن', unitName: 'عدد', packs: ['حزمة'], referenced: false },
];

let saved: BuilderLine[][];
let used: string[];
let unused: string[];
/** Where the pointer is: below y=300 is the component list, above is the product; lines are 50 high from y=40. */
function layout() {
  const zones = () => ({
    product: document.querySelector('[data-zone="product"]'),
    list: document.querySelector('[data-zone="list"]'),
    remove: document.querySelector('[data-zone="remove"]'),
  });
  document.elementFromPoint = ((x: number, y: number) => {
    const z = zones();
    if (x < 0) return document.body;
    if (x > 900 && z.remove) return z.remove;
    return (y < 300 ? z.product : z.list) as Element;
  }) as typeof document.elementFromPoint;
  const lineEls = [...document.querySelectorAll<HTMLElement>('[data-line]')];
  lineEls.forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: 40 + i * 60, height: 50, bottom: 90 + i * 60, left: 0, right: 300, width: 300, x: 0, y: 40 + i * 60, toJSON: () => ({}) });
  });
}

function mount(initial: BuilderLine[] = []) {
  saved = [];
  used = [];
  unused = [];
  const save = vi.fn(async (lines: BuilderLine[]): Promise<BuilderState> => { saved.push(lines); return { ok: true, version: 1 }; });
  render(
    <RecipeBuilder
      components={COMPONENTS}
      initial={initial}
      version={initial.length ? 1 : null}
      save={save}
      addUse={async (id) => void used.push(id)}
      removeUse={async (id) => void unused.push(id)}
    />,
  );
  return save;
}
const linesOnProduct = () => [...document.querySelectorAll('[data-line]')].map((n) => (n as HTMLElement).dataset.line);
const comp = (id: string) => document.querySelector<HTMLElement>(`[data-component="${id}"]`)!;
const line = (id: string) => document.querySelector<HTMLElement>(`[data-line="${id}"]`)!;

const pointer = (type: string, init: Record<string, unknown>) => fireEvent(document, new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }));

describe('the recipe builder', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts empty and says the recipe is optional; unreferenced components wait behind «كل المكوّنات»', () => {
    mount();
    expect(screen.getByText(/الوصفة اختيارية/)).toBeTruthy();
    expect(screen.queryByText('كرتونة شحن')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /كل المكوّنات/ }));
    expect(screen.getByText('كرتونة شحن')).toBeTruthy();
    expect((screen.getByRole('button', { name: /احفظ الوصفة/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('by mouse: dropping a component on the product adds a line with its quantity focused; dragging a line reorders it; dragging it out removes it', () => {
    mount();
    layout();
    // drag «عبوة» onto the product
    fireEvent.pointerDown(comp('bottle'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 400, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 380 });
    expect(document.querySelector('.rb-ghost')).toBeTruthy();
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 100 });
    pointer('pointerup', { pointerType: 'mouse', clientX: 60, clientY: 100 });
    expect(linesOnProduct()).toEqual(['bottle']);
    expect(document.activeElement).toBe(within(line('bottle')).getByLabelText(/كم عبوة/));
    // two more, in the slot they were dropped into
    layout();
    fireEvent.pointerDown(comp('cap'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 400, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 200 });
    pointer('pointerup', { pointerType: 'mouse', clientX: 60, clientY: 200 }); // below the only line → the end
    layout();
    fireEvent.pointerDown(comp('label'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 400, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 45 });
    pointer('pointerup', { pointerType: 'mouse', clientX: 60, clientY: 45 }); // above the first line → the start
    expect(linesOnProduct()).toEqual(['label', 'bottle', 'cap']);
    // reorder: drag «غطا» (index 2) above the first line
    layout();
    fireEvent.pointerDown(line('cap'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 190, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 150 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 45 });
    pointer('pointerup', { pointerType: 'mouse', clientX: 60, clientY: 45 });
    expect(linesOnProduct()).toEqual(['cap', 'label', 'bottle']);
    // drag a line out to the component list: removed
    layout();
    fireEvent.pointerDown(line('label'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 110, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 200 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 400 });
    pointer('pointerup', { pointerType: 'mouse', clientX: 60, clientY: 400 });
    expect(linesOnProduct()).toEqual(['cap', 'bottle']);
    // and onto the «شيلها» zone that appears while dragging a line
    layout();
    fireEvent.pointerDown(line('bottle'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 110, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 150 });
    expect(screen.getByText('شيلها')).toBeTruthy();
    layout();
    pointer('pointermove', { pointerType: 'mouse', clientX: 950, clientY: 150 });
    pointer('pointerup', { pointerType: 'mouse', clientX: 950, clientY: 150 });
    expect(linesOnProduct()).toEqual(['cap']);
    expect(screen.queryByText('شيلها')).toBeNull(); // the zone is only there while dragging
  });

  it('by touch: a short press then a drag works; a swipe before the press is long enough does not drag (the page scrolls)', () => {
    mount();
    layout();
    // swipe: the finger moves before 250 ms → no drag, nothing added
    fireEvent.pointerDown(comp('bottle'), { pointerType: 'touch', clientX: 50, clientY: 400, pointerId: 1 });
    pointer('pointermove', { pointerType: 'touch', clientX: 50, clientY: 360 });
    act(() => { vi.advanceTimersByTime(400); });
    pointer('pointermove', { pointerType: 'touch', clientX: 50, clientY: 100 });
    pointer('pointerup', { pointerType: 'touch', clientX: 50, clientY: 100 });
    expect(linesOnProduct()).toEqual([]);
    expect(document.querySelector('.rb-ghost')).toBeNull();
    // press and hold, then drag
    fireEvent.pointerDown(comp('bottle'), { pointerType: 'touch', clientX: 50, clientY: 400, pointerId: 1 });
    act(() => { vi.advanceTimersByTime(300); });
    expect(document.querySelector('.rb-ghost')).toBeTruthy(); // the drag has started
    pointer('pointermove', { pointerType: 'touch', clientX: 50, clientY: 120 });
    pointer('pointerup', { pointerType: 'touch', clientX: 50, clientY: 120 });
    expect(linesOnProduct()).toEqual(['bottle']);
    // a touch drag of the line out to the list removes it
    layout();
    fireEvent.pointerDown(line('bottle'), { pointerType: 'touch', clientX: 50, clientY: 60, pointerId: 1 });
    act(() => { vi.advanceTimersByTime(300); });
    pointer('pointermove', { pointerType: 'touch', clientX: 50, clientY: 420 });
    pointer('pointerup', { pointerType: 'touch', clientX: 50, clientY: 420 });
    expect(linesOnProduct()).toEqual([]);
  });

  it('a drop outside both areas cancels', () => {
    mount();
    layout();
    fireEvent.pointerDown(comp('bottle'), { pointerType: 'mouse', button: 0, clientX: 50, clientY: 400, pointerId: 1 });
    pointer('pointermove', { pointerType: 'mouse', clientX: 60, clientY: 390 });
    pointer('pointerup', { pointerType: 'mouse', clientX: -5, clientY: 390 });
    expect(linesOnProduct()).toEqual([]);
  });

  it('the keyboard does the same: Space on a component adds it; Space lifts a line, arrows move it, Space drops; down past the end arms «شيلها»', () => {
    mount([{ materialItemId: 'bottle', qty: '1', unitLabel: '' }, { materialItemId: 'cap', qty: '1', unitLabel: '' }]);
    fireEvent.keyDown(comp('label'), { key: ' ' });
    expect(linesOnProduct()).toEqual(['bottle', 'cap', 'label']);
    // lift «عبوة», move it down twice, drop
    fireEvent.keyDown(line('bottle'), { key: ' ' });
    expect(line('bottle').dataset.lifted).toBeTruthy();
    fireEvent.keyDown(line('bottle'), { key: 'ArrowDown' });
    fireEvent.keyDown(line('bottle'), { key: 'ArrowDown' });
    fireEvent.keyDown(line('bottle'), { key: ' ' });
    expect(linesOnProduct()).toEqual(['cap', 'label', 'bottle']);
    expect(line('bottle').dataset.lifted).toBeUndefined();
    // up
    fireEvent.keyDown(line('bottle'), { key: ' ' });
    fireEvent.keyDown(line('bottle'), { key: 'ArrowUp' });
    fireEvent.keyDown(line('bottle'), { key: ' ' });
    expect(linesOnProduct()).toEqual(['cap', 'bottle', 'label']);
    // Escape puts a lifted line back where it was
    fireEvent.keyDown(line('cap'), { key: ' ' });
    fireEvent.keyDown(line('cap'), { key: 'ArrowDown' });
    fireEvent.keyDown(line('cap'), { key: 'Escape' });
    expect(linesOnProduct()).toEqual(['cap', 'bottle', 'label']);
    // remove: lift the last line, down once more arms «شيلها», Space removes
    fireEvent.keyDown(line('label'), { key: ' ' });
    fireEvent.keyDown(line('label'), { key: 'ArrowDown' });
    expect(line('label').dataset.armed).toBeTruthy();
    fireEvent.keyDown(line('label'), { key: ' ' });
    expect(linesOnProduct()).toEqual(['cap', 'bottle']);
    // typing in a quantity box never lifts the line
    const qty = within(line('cap')).getByLabelText(/كم غطا/);
    fireEvent.keyDown(qty, { key: ' ' });
    expect(line('cap').dataset.lifted).toBeUndefined();
  });

  it('a component that is not yet «بيستعمل لـ» the product is tied to it when dropped, quietly, with an undo', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /كل المكوّنات/ }));
    layout();
    fireEvent.keyDown(comp('carton'), { key: ' ' });
    expect(linesOnProduct()).toEqual(['carton']);
    expect(used).toEqual(['carton']);
    expect(screen.getByText(/انربط بالمنتج/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(unused).toEqual(['carton']);
    expect(screen.queryByText(/انربط بالمنتج/)).toBeNull();
    // the pack units of the component are offered on its line
    expect(within(line('carton')).getByRole('combobox')).toBeTruthy();
    expect(within(line('carton')).getByRole('option', { name: 'حزمة' })).toBeTruthy();
  });

  it('saves the lines as typed, fractions included', async () => {
    const save = mount([{ materialItemId: 'bottle', qty: '', unitLabel: '' }]);
    fireEvent.change(within(line('bottle')).getByLabelText(/كم عبوة/), { target: { value: '1/50' } });
    vi.useRealTimers();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /احفظ نسخة جديدة/ })); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(saved[0]).toEqual([{ materialItemId: 'bottle', qty: '1/50', unitLabel: '' }]);
    expect(await screen.findByText(/انحفظت الوصفة/)).toBeTruthy();
  });
});
