/**
 * Anthropic by API key. Shapes verified against the provider's own documentation at build time (platform.claude.com, «Create a Message» and «Tool use»):
 * `POST {base}/v1/messages` with `x-api-key`, `anthropic-version` and `content-type`; body `{model, max_tokens, system, messages, tools:[{name, description, input_schema}]}`;
 * the answer's `content` holds `text` and `tool_use {id, name, input}` blocks, `stop_reason` (`tool_use` for a call), `usage {input_tokens, output_tokens}`;
 * a tool's result goes back as a user message with `{type:'tool_result', tool_use_id, content}` blocks. The version header is a setting (`ai.anthropicVersion`).
 */
import { type Conn, type Fetcher, type Msg, ProviderError, type Reply, type Request } from '../types';

const DEFAULT_BASE = 'https://api.anthropic.com';

function toWire(messages: Msg[]) {
  return messages.map((m) => {
    if (m.role === 'user') return { role: 'user', content: m.text };
    if (m.role === 'assistant') {
      return { role: 'assistant', content: [...(m.text ? [{ type: 'text', text: m.text }] : []), ...m.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }))] };
    }
    return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })) };
  });
}

export async function complete(conn: Conn, req: Request, fetcher: Fetcher = fetch): Promise<Reply> {
  const base = (conn.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetcher(`${base}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': conn.key, 'anthropic-version': conn.anthropicVersion, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: conn.model, max_tokens: req.maxTokens, system: req.system, messages: toWire(req.messages),
        ...(req.tools.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })), tool_choice: { type: 'auto' } } : {}),
      }),
      signal: AbortSignal.timeout(conn.timeoutMs),
      redirect: 'error',
    });
  } catch {
    throw new ProviderError('NETWORK', 'ما قدرنا نوصل للمزوّد');
  }
  if (!res.ok) throw new ProviderError('HTTP', `رد المزوّد برقم ${res.status}`, res.status);
  let json: { content?: { type: string; text?: string; id?: string; name?: string; input?: unknown }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } };
  try {
    json = await res.json();
  } catch {
    throw new ProviderError('BAD_ANSWER', 'جواب المزوّد مش مفهوم');
  }
  if (!Array.isArray(json.content)) throw new ProviderError('BAD_ANSWER', 'جواب المزوّد مش مفهوم');
  const calls = json.content.filter((b) => b.type === 'tool_use' && b.id && b.name).map((b) => ({ id: String(b.id), name: String(b.name), args: (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown> }));
  const text = json.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim();
  return { text, calls, usage: { input: json.usage?.input_tokens ?? 0, output: json.usage?.output_tokens ?? 0 }, stop: json.stop_reason ?? '' };
}
