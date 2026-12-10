import { describe, expect, it } from 'vitest';
import { GuardError, guardResult } from '@/core/ai/guard';
import { complete as anthropic } from '@/core/ai/providers/anthropic';
import { complete as openai } from '@/core/ai/providers/openai-compat';
import { ProviderError, type Conn, type Request } from '@/core/ai/types';

const PHONE_LIKE = ['079', '1234567'].join('');
const conn: Conn = { baseUrl: 'https://stand-in.test', key: 'test-key-0001', model: 'test-model', timeoutMs: 2000, anthropicVersion: '2026-10-21' };
const req: Request = { system: 'sys', maxTokens: 50, messages: [{ role: 'user', text: 'hi' }], tools: [{ name: 'low_stock', description: 'd', schema: { type: 'object', properties: {} } }] };
const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;

describe('the guard: what a tool may hand to a model', () => {
  it('lets aggregates and ids through', () => {
    expect(() => guardResult({ total: '12.500', rows: [{ label: 'المحافظ', amount: '10.000' }], itemId: 'a1b2-c3d4', name: 'كيس تغليف' })).not.toThrow();
  });
  it('refuses a key that names a note, a person or a contact — at any depth', () => {
    for (const k of ['note', 'memo', 'customerName', 'address', 'phone', 'email', 'description', 'comment']) {
      expect(() => guardResult({ a: [{ [k]: 'x' }] })).toThrow(GuardError);
    }
  });
  it('refuses a phone-shaped run of digits, Western or Arabic-Indic, with or without separators', () => {
    for (const v of [PHONE_LIKE, '+962 79 123 4567', '079-123-4567', '\u0660\u0667\u0669\u0661\u0662\u0663\u0664\u0665\u0666\u0667', `اتصل ${PHONE_LIKE} هلّق`]) expect(() => guardResult({ name: v })).toThrow(GuardError);
  });
  it('keeps ordinary figures: a short number, a date, a decimal', () => {
    expect(() => guardResult({ day: '2026-12-10', value: '1234567.123', qty: '12' })).not.toThrow();
  });
  it('a UUID is an id, not a phone, whatever digits it happens to hold', () => {
    expect(() => guardResult({ proposalId: '12345678-1234-5678-1234-567812345678' })).not.toThrow();
  });
  it('refuses a string too long to be a name', () => {
    expect(() => guardResult({ name: 'ا'.repeat(200) })).toThrow(GuardError);
  });
});

describe('the Anthropic adapter, against a stand-in', () => {
  it('sends the documented shape and reads text, tool calls and usage', async () => {
    let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'تمام' }, { type: 'tool_use', id: 'tu_1', name: 'low_stock', input: {} }], stop_reason: 'tool_use', usage: { input_tokens: 11, output_tokens: 7 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await anthropic(conn, req, f);
    expect(seen!.url).toBe('https://stand-in.test/v1/messages');
    expect(seen!.headers['x-api-key']).toBe('test-key-0001');
    expect(seen!.headers['anthropic-version']).toBe('2026-10-21');
    expect(seen!.body).toMatchObject({ model: 'test-model', max_tokens: 50, system: 'sys', tool_choice: { type: 'auto' } });
    expect((seen!.body.tools as { input_schema: unknown }[])[0]!.input_schema).toBeTruthy();
    expect(r).toEqual({ text: 'تمام', calls: [{ id: 'tu_1', name: 'low_stock', args: {} }], usage: { input: 11, output: 7 }, stop: 'tool_use' });
  });
  it('sends a tool result back as a user message', async () => {
    let body: { messages: { role: string; content: unknown }[] } | null = null;
    const f = (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response(JSON.stringify({ content: [{ type: 'text', text: 'x' }], usage: {} })); }) as unknown as typeof fetch;
    await anthropic(conn, { ...req, messages: [{ role: 'user', text: 'q' }, { role: 'assistant', text: '', calls: [{ id: 'tu_1', name: 'low_stock', args: {} }] }, { role: 'tool', results: [{ id: 'tu_1', name: 'low_stock', content: '{}' }] }] }, f);
    expect(body!.messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: '{}' }] });
  });
  it('turns a network failure, an HTTP error and a broken answer into plain provider errors', async () => {
    await expect(anthropic(conn, req, (async () => { throw new Error('boom'); }) as unknown as typeof fetch)).rejects.toMatchObject({ code: 'NETWORK' });
    await expect(anthropic(conn, req, reply({}, 529))).rejects.toMatchObject({ code: 'HTTP', status: 529 });
    await expect(anthropic(conn, req, reply({ nope: 1 }))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('the OpenAI-compatible adapter (shape NOT verified against the vendor docs — see BACKLOG_P2), against a stand-in', () => {
  it('reads text, JSON-string tool arguments and usage', async () => {
    let url = '';
    const f = (async (u: string) => { url = u; return new Response(JSON.stringify({ choices: [{ message: { content: 'جواب', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'low_stock', arguments: '{"a":1}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 3 } })); }) as unknown as typeof fetch;
    const r = await openai(conn, req, f);
    expect(url).toBe('https://stand-in.test/chat/completions');
    expect(r.text).toBe('جواب');
    expect(r.calls).toEqual([{ id: 'c1', name: 'low_stock', args: { a: 1 } }]);
    expect(r.usage).toEqual({ input: 5, output: 3 });
  });
  it('a failure is a plain provider error', async () => {
    await expect(openai(conn, req, reply({}, 500))).rejects.toMatchObject({ code: 'HTTP' });
  });
});
