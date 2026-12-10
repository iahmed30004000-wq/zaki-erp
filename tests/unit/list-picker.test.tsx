// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListPicker } from '@/components/screens/ListPicker';

afterEach(cleanup);

type Calls = { url: string; method: string; body?: Record<string, string> }[];
let calls: Calls;

/** A stand-in for /api/general/*: the lists a purchase form names, and the creation it answers. */
function stubApi() {
  calls = [];
  const lists: Record<string, { id: string; label: string }[]> = {
    warehouses: [{ id: 'w1', label: 'مخزن عمّان' }],
    suppliers: [],
    units: [{ id: 'u1', label: 'لتر' }],
    countries: [{ id: 'c1', label: 'الأردن' }],
  };
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const list = u.split('/').pop()!;
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : undefined;
    calls.push({ url: u, method, body });
    if (method === 'POST') {
      const row = { id: `new-${list}-${lists[list].length}`, label: body!.name };
      lists[list].push(row);
      return new Response(JSON.stringify(row), { status: 201 });
    }
    return new Response(JSON.stringify({ rows: lists[list] }));
  }) as unknown as typeof fetch;
}

beforeEach(stubApi);

/** The purchase form of S08, in miniature: a warehouse, a supplier and a unit, each addable from inside the form. */
function PurchaseFormMock() {
  const [w, setW] = useState<string | null>(null);
  const [s, setS] = useState<string | null>(null);
  const [u, setU] = useState<string | null>(null);
  return (
    <form>
      <ListPicker list="warehouses" label="المخزن" value={w} onChange={setW} name="warehouseId" />
      <ListPicker list="suppliers" label="المورّد" value={s} onChange={setS} name="supplierId" />
      <ListPicker list="units" label="الوحدة" value={u} onChange={setU} name="unitId" />
      <output data-testid="picked">{JSON.stringify({ w, s, u })}</output>
    </form>
  );
}

describe('inline create from a form: «+ جديد» returns the new row selected', () => {
  it('a unit needs only its name: one tap and it is the form’s choice', async () => {
    render(<PurchaseFormMock />);
    const box = screen.getByRole('combobox', { name: 'الوحدة' });
    await userEvent.click(box);
    await userEvent.type(box, 'كرتونة');
    await userEvent.click(screen.getByRole('button', { name: '+ جديد: كرتونة' }));
    await waitFor(() => expect(screen.getByTestId('picked').textContent).toContain('new-units-1'));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/general/units', body: { name: 'كرتونة' } });
  });

  it('a supplier asks one more thing (مورّد أو مصنع), then comes back selected', async () => {
    render(<PurchaseFormMock />);
    const box = screen.getByRole('combobox', { name: 'المورّد' });
    await userEvent.click(box);
    await userEvent.type(box, 'مصنع الأمل');
    await userEvent.click(screen.getByRole('button', { name: '+ جديد: مصنع الأمل' }));
    await userEvent.selectOptions(await screen.findByLabelText('نوعه'), 'FACTORY');
    await userEvent.click(screen.getByRole('button', { name: 'أضف' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('picked').textContent!).s).toBe('new-suppliers-0'));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/general/suppliers', body: { name: 'مصنع الأمل', kind: 'FACTORY' } });
    expect((screen.getByRole('combobox', { name: 'المورّد' }) as HTMLInputElement).value).toBe('مصنع الأمل');
  });

  it('a warehouse asks for its country, among the existing ones, and the hidden field carries the id', async () => {
    const { container } = render(<PurchaseFormMock />);
    const box = screen.getByRole('combobox', { name: 'المخزن' });
    await userEvent.click(box);
    await userEvent.type(box, 'مخزن عين ترما');
    await userEvent.click(screen.getByRole('button', { name: '+ جديد: مخزن عين ترما' }));
    await userEvent.selectOptions(await screen.findByLabelText('البلد'), 'c1');
    await userEvent.click(screen.getByRole('button', { name: 'أضف' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('picked').textContent!).w).toBe('new-warehouses-1'));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ body: { name: 'مخزن عين ترما', countryId: 'c1' } });
    expect((container.querySelector('input[name="warehouseId"]') as HTMLInputElement).value).toBe('new-warehouses-1');
  });

  it('typing a name that already exists offers no «جديد»', async () => {
    render(<PurchaseFormMock />);
    const box = screen.getByRole('combobox', { name: 'الوحدة' });
    await userEvent.click(box);
    await userEvent.type(box, 'لتر');
    expect(screen.queryByRole('button', { name: /جديد/ })).toBeNull();
  });
});
