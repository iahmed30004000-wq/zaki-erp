/**
 * Runs the model-provider stand-in as a small web server: `FAKE_AI=yes FAKE_AI_KEY=test-… npx tsx tools/fake-ai/server.ts`. Refuses to start without `FAKE_AI=yes`:
 * it is for tests and erp-test only, never part of a production image.
 */
import { createServer } from 'node:http';
import { createFakeAi } from './ai';

if (process.env.FAKE_AI !== 'yes') {
  console.error('fake-ai refuses to start: set FAKE_AI=yes (it is a stand-in for tests and erp-test only).');
  process.exit(1);
}
const fake = createFakeAi({ key: process.env.FAKE_AI_KEY ?? 'test-fake-ai-key' });
const port = Number.parseInt(process.env.FAKE_AI_PORT ?? '4012', 10);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks) });
  const out = await fake.handle(request);
  res.writeHead(out.status, Object.fromEntries(out.headers.entries()));
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`fake-ai (stand-in) on 127.0.0.1:${port}`));
