/**
 * Runs the stand-in as a small web server: `FAKE_OMS=yes FAKE_OMS_KEY=test-… npx tsx tools/fake-oms/server.ts`.
 * It refuses to start without `FAKE_OMS=yes`, so it cannot be started by accident next to real data. Never part of a production image.
 */
import { createServer } from 'node:http';
import { sign } from '../../src/core/links/signature';
import { createFakeOms } from './oms';

if (process.env.FAKE_OMS !== 'yes') {
  console.error('fake-oms refuses to start: set FAKE_OMS=yes (it is a stand-in for tests and erp-test only).');
  process.exit(1);
}

const key = process.env.FAKE_OMS_KEY ?? 'test-fake-oms-key';
const port = Number.parseInt(process.env.FAKE_OMS_PORT ?? '4010', 10);
const pokeUrl = process.env.FAKE_OMS_POKE_URL;
const pokeSecret = process.env.FAKE_OMS_POKE_SECRET ?? 'test-fake-oms-signing';

const fake = createFakeOms({ key, poke: pokeUrl ? { url: pokeUrl, secret: pokeSecret, sign } : undefined });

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
}).listen(port, '127.0.0.1', () => console.log(`fake-oms (stand-in) on 127.0.0.1:${port}`));
