/**
 * A stand-in for a model provider (S19), in the shape of the Anthropic Messages answer. Scripted, never intelligent: it reads the question and the tool results that came back
 * and replies with the next step — so a browser test can walk the whole loop (read a tool, propose, answer) without any real provider. Made-up data only.
 *
 *   question «اقترح شراء <اسم صنف>»  → list_warehouses → available_of {name} → propose_action PURCHASE_DRAFT → a closing sentence
 *   any other question                → a closing sentence at once
 */
interface Block { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: string }
interface Wire { messages: { role: string; content: string | Block[] }[]; tools?: { name: string }[] }

export function createFakeAi(o: { key: string }) {
  let calls = 0;
  const callTool = (name: string, input: unknown) => ({ content: [{ type: 'tool_use', id: `tu_${calls}`, name, input }], stop_reason: 'tool_use', usage: { input_tokens: 30, output_tokens: 10 } });
  const say = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 30, output_tokens: 10 } });
  const results = (w: Wire) => w.messages.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result') : []));
  const firstText = (w: Wire) => { const m = w.messages[0]; return typeof m?.content === 'string' ? m.content : ''; };

  return {
    async handle(req: Request): Promise<Response> {
      const url = new URL(req.url);
      if (url.pathname === '/__fake/state') return Response.json({ calls });
      if (req.method !== 'POST' || url.pathname !== '/v1/messages') return Response.json({ error: 'not found' }, { status: 404 });
      if (req.headers.get('x-api-key') !== o.key) return Response.json({ error: 'bad key' }, { status: 401 });
      calls++;
      const w = (await req.json()) as Wire;
      const question = firstText(w);
      const name = /اقترح شراء\s+(.+)$/.exec(question)?.[1]?.trim();
      if (!name) return Response.json(say('هاد جواب تجريبي من المزوّد الوهمي.'));
      const rs = results(w);
      if (rs.length === 0) return Response.json(callTool('list_warehouses', {}));
      if (rs.length === 1) return Response.json(callTool('available_of', { name }));
      if (rs.length === 2) {
        const wh = (JSON.parse(String(rs[0]!.content)) as { warehouses?: { id: string }[] }).warehouses?.[0];
        const item = (JSON.parse(String(rs[1]!.content)) as { items?: { itemId: string; available: string }[] }).items?.[0];
        if (!wh || !item) return Response.json(say('ما لقيت الصنف أو المخزن.'));
        return Response.json(callTool('propose_action', { kind: 'PURCHASE_DRAFT', payload: { itemId: item.itemId, warehouseId: wh.id, qty: '25' }, reason: 'المتاح قليل مقارنة بالطلب', figures: [{ label: 'المتاح حاليًا', value: item.available, formula: 'المتاح = الموجود بالمخازن − المحجوز لطلبات.' }] }));
      }
      return Response.json(say('اقترحت مسودة شراء 25 قطعة، وبتنتظر موافقتك.'));
    },
  };
}
