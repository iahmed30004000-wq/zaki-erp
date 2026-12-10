/**
 * Next runs `register` once per server start. The background runner (links) is Node-only, and Next must see the literal
 * `process.env.NEXT_RUNTIME` here to keep Node modules out of the edge bundle — the one read of the environment outside src/core.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startRunner } = await import('./jobs/runner');
    startRunner();
  }
}
