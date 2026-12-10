#!/usr/bin/env node
/**
 * Copies what the browser needs from the vendored kit (packages/zaki-ui) to public/zaki-ui:
 * the icon sprite, the fonts with their licence text, and the font-face sheet. public/zaki-ui is generated (git-ignored);
 * the kit in packages/ stays the one source. Run by `npm run dev`, `npm run build` and `postinstall`.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';

const from = 'packages/zaki-ui';
const to = 'public/zaki-ui';
if (!existsSync(from)) process.exit(0);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const f of ['icons.svg', 'fonts.css', 'LICENSES.md']) cpSync(`${from}/${f}`, `${to}/${f}`);
cpSync(`${from}/fonts`, `${to}/fonts`, { recursive: true });
if (existsSync(`${from}/REMIX-ICON-LICENSE.txt`)) cpSync(`${from}/REMIX-ICON-LICENSE.txt`, `${to}/REMIX-ICON-LICENSE.txt`);
