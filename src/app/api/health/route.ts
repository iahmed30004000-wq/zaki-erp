import { db } from '@/core/db';

/** Public on purpose: the uptime monitor and the container health check ask it without a session. It says nothing about the data. */
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
