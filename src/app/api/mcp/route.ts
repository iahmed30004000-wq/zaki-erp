import { db } from '@/core/db';
import { withDoor } from '@/core/doors/auth';
import { defsFor, runTool } from '@/core/ai/tools';

/**
 * The connector door (S19): Streamable-HTTP MCP, JSON-RPC 2.0 over POST — the owner's own assistant (a chat app of his choice) reads the ERP's numbers and may
 * PROPOSE; it can never execute, because the only writing tool writes a proposal that waits for a person. Key with the `mcp.use` scope and the cost mark.
 * (The wire format here follows the public MCP spec from memory — it was not checked against the live spec in this build; see BACKLOG_P2.)
 */
const PROTOCOL = '2025-03-26';
const rpc = (id: unknown, result: unknown) => Response.json({ jsonrpc: '2.0', id, result });
const rpcErr = (id: unknown, code: number, message: string) => Response.json({ jsonrpc: '2.0', id, error: { code, message } });

export const POST = withDoor(db, 'mcp.use', async (req, access) => {
  if (!access.costs) return Response.json({ code: 'costs.required' }, { status: 403 });
  let msg: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try { msg = (await req.json()) as typeof msg; } catch { return rpcErr(null, -32700, 'bad json'); }
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(msg?.id ?? null, -32600, 'bad request');
  const id = msg.id ?? null;
  if (msg.method.startsWith('notifications/')) return new Response(null, { status: 202 });
  switch (msg.method) {
    case 'initialize':
      return rpc(id, { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'erp', version: '1' }, instructions: 'اقرا الأرقام واقترح إجراءات؛ كل اقتراح بينتظر موافقة الإنسان بصندوق الموافقات.' });
    case 'ping':
      return rpc(id, {});
    case 'tools/list':
      return rpc(id, { tools: defsFor(() => true).map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const args = (msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {}) as Record<string, unknown>;
      if (!defsFor(() => true).some((t) => t.name === name)) return rpcErr(id, -32602, 'unknown tool');
      const r = await runTool({ db, now: new Date(), source: 'CONNECTOR', userId: null, can: () => true }, name, args);
      return rpc(id, { content: [{ type: 'text', text: r.text }], isError: !r.ok });
    }
    default:
      return rpcErr(id, -32601, 'method not found');
  }
});

export const GET = withDoor(db, 'mcp.use', async () => new Response(null, { status: 405, headers: { Allow: 'POST' } }));
