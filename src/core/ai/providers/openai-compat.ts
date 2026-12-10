/**
 * Any OpenAI-compatible endpoint by address + key (GPT, Gemini through its compatible endpoint, the owner's own server).
 * ⚠️ NOT VERIFIED against the providers' documentation: their hosts were not reachable from the build session. The shape below is the widely used chat-completions one
 * (`POST {address}/chat/completions`, `Authorization: Bearer`, `tools:[{type:'function', function:{name, description, parameters}}]`, an answer `choices[0].message` with
 * `content` and `tool_calls[{id, function:{name, arguments (a JSON string)}}]`, `usage {prompt_tokens, completion_tokens}`, a result sent back as `{role:'tool', tool_call_id, content}`).
 * It is proved only against a stand-in; check each provider's page before the owner relies on it (BACKLOG_P2.md).
 */
import { type Conn, type Fetcher, type Msg, ProviderError, type Reply, type Request } from '../types';

function toWire(system: string, messages: Msg[]) {
  const out: unknown[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      out.push({ role: 'assistant', content: m.text || null, ...(m.calls.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) });
    } else for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.content });
  }
  return out;
}

export async function complete(conn: Conn, req: Request, fetcher: Fetcher = fetch): Promise<Reply> {
  if (!conn.baseUrl) throw new ProviderError('NETWORK', 'ما في عنوان للمزوّد');
  let res: Response;
  try {
    res = await fetcher(`${conn.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { ...(conn.key ? { authorization: `Bearer ${conn.key}` } : {}), 'content-type': 'application/json' },
      body: JSON.stringify({
        model: conn.model, max_tokens: req.maxTokens, messages: toWire(req.system, req.messages),
        ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })), tool_choice: 'auto' } : {}),
      }),
      signal: AbortSignal.timeout(conn.timeoutMs),
      redirect: 'error',
    });
  } catch {
    throw new ProviderError('NETWORK', 'ما قدرنا نوصل للمزوّد');
  }
  if (!res.ok) throw new ProviderError('HTTP', `رد المزوّد برقم ${res.status}`, res.status);
  let json: { choices?: { message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try {
    json = await res.json();
  } catch {
    throw new ProviderError('BAD_ANSWER', 'جواب المزوّد مش مفهوم');
  }
  const msg = json.choices?.[0]?.message;
  if (!msg) throw new ProviderError('BAD_ANSWER', 'جواب المزوّد مش مفهوم');
  const calls = (msg.tool_calls ?? []).filter((c) => c.id && c.function?.name).map((c) => {
    let args: Record<string, unknown> = {};
    try { const v = JSON.parse(c.function!.arguments ?? '{}'); if (v && typeof v === 'object') args = v as Record<string, unknown>; } catch { /* a call with bad arguments is answered as an error by the loop */ args = { __bad: true }; }
    return { id: String(c.id), name: String(c.function!.name), args };
  });
  return { text: (msg.content ?? '').trim(), calls, usage: { input: json.usage?.prompt_tokens ?? 0, output: json.usage?.completion_tokens ?? 0 }, stop: json.choices?.[0]?.finish_reason ?? '' };
}
