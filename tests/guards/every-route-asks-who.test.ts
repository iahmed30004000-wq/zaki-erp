import { describe, expect, it } from 'vitest';
import { pageAsksWho, routeAsksWho, unguardedActions } from '../helpers/guards';
import { read, walk } from '../helpers/files';

/** Public on purpose, each with its reason. Anything else must be guarded. */
const PUBLIC_ROUTES = [
  'src/app/api/health/route.ts', // the uptime monitor and container health check; says nothing about data
  'src/app/api/hooks/oms/route.ts', // the order system's delivery: it has no session, it proves itself with the HMAC signature (refused without the sealed secret)
  'src/app/api/hooks/workspace/route.ts', // the task system's approved request: no session, it proves itself with the same HMAC signature (seconds or milliseconds), and moves no money
];
const PUBLIC_ACTIONS = ['login', 'logout', 'setupOwner']; // login/logout are how one becomes/stops being a person; setup is guarded by the bootstrap token and «no user yet»
const PUBLIC_PAGES = ['src/app/(auth)/login/page.tsx', 'src/app/(auth)/setup/page.tsx', 'src/app/not-found.tsx', 'src/app/forbidden.tsx'];

describe('every door asks «who are you and what may you do»', () => {
  it('every API route is wrapped in withAuth, or is on the public list', () => {
    const routes = walk('src/app', (p) => /route\.ts$/.test(p));
    expect(routes.length).toBeGreaterThan(0);
    const bad = routes.filter((r) => !routeAsksWho(read(r), r, PUBLIC_ROUTES));
    expect(bad).toEqual([]);
  });

  it('every server action calls requireUser or requirePermission first, or is a named public one', () => {
    const files = walk('src/app', (p) => /actions\.ts$/.test(p));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(unguardedActions(read(f), PUBLIC_ACTIONS), f).toEqual([]);
  });

  it('every page inside the app shell asks for itself — a layout is not a guard, it does not run on every navigation', () => {
    const pages = walk('src/app/(app)', (p) => /page\.tsx$/.test(p));
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.filter((p) => !pageAsksWho(read(p)))).toEqual([]);
    for (const p of PUBLIC_PAGES) expect(typeof read(p)).toBe('string'); // the list names real files
  });

  it('and the guard can tell: it fails on an unguarded route, action and page', () => {
    expect(routeAsksWho('export async function GET() { return Response.json({}) }', 'src/app/api/x/route.ts', PUBLIC_ROUTES)).toBe(false);
    expect(routeAsksWho('export const GET = withAuth(null, async () => Response.json({}))', 'src/app/api/x/route.ts', PUBLIC_ROUTES)).toBe(true);
    expect(routeAsksWho('// withAuth( is mentioned only in a comment\nexport async function GET() {}', 'src/app/api/x/route.ts', PUBLIC_ROUTES)).toBe(false);
    // one wrapped handler does not excuse an unwrapped one in the same file; a generic wrapper still counts
    expect(routeAsksWho('export const GET = withAuth(null, async () => Response.json({}))\nexport async function POST() { return Response.json({}) }', 'src/app/api/x/route.ts', PUBLIC_ROUTES)).toBe(false);
    expect(routeAsksWho('export const GET = withAuth(null, async () => Response.json({}))\nexport const POST = async () => Response.json({})', 'src/app/api/x/route.ts', PUBLIC_ROUTES)).toBe(false);
    expect(routeAsksWho('export const GET = withAuth<Ctx>(null, async () => Response.json({}))\nexport const POST = withAuth<Ctx>(null, async () => Response.json({}))', 'src/app/api/x/route.ts', PUBLIC_ROUTES)).toBe(true);
    expect(unguardedActions("'use server'\nexport async function drop(id: string) {\n  await db.user.delete({ where: { id } })\n}", PUBLIC_ACTIONS)).toEqual(['drop']);
    expect(unguardedActions("export async function ok() {\n  await requirePermission('x')\n}", PUBLIC_ACTIONS)).toEqual([]);
    expect(pageAsksWho('export default async function P() { return null }')).toBe(false);
  });
});
