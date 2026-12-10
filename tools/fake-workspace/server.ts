/**
 * Runs the task-system stand-in as a small web server: `FAKE_WORKSPACE=yes FAKE_WORKSPACE_KEY=test-… npx tsx tools/fake-workspace/server.ts`.
 * It refuses to start without `FAKE_WORKSPACE=yes`, so it cannot be started by accident next to real data. Never part of a production image.
 */
import { createServer } from 'node:http';
import { sign } from '../../src/core/links/signature';
import { createFakeWorkspace } from './workspace';

if (process.env.FAKE_WORKSPACE !== 'yes') {
  console.error('fake-workspace refuses to start: set FAKE_WORKSPACE=yes (it is a stand-in for tests and erp-test only).');
  process.exit(1);
}

const key = process.env.FAKE_WORKSPACE_KEY ?? 'test-fake-workspace-key';
const port = Number.parseInt(process.env.FAKE_WORKSPACE_PORT ?? '4011', 10);
const approveUrl = process.env.FAKE_WORKSPACE_APPROVE_URL;
const secret = process.env.FAKE_WORKSPACE_SIGNING ?? 'test-fake-workspace-signing';

const fake = createFakeWorkspace({ key, approval: approveUrl ? { url: approveUrl, secret, sign } : undefined });

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body });
  const out = await fake.handle(request);
  res.writeHead(out.status, Object.fromEntries(out.headers.entries()));
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`fake-workspace (stand-in) on 127.0.0.1:${port}`));
