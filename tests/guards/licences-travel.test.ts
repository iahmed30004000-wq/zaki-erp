import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { read } from '../helpers/files';

const KIT = 'packages/zaki-ui';

describe('the kit’s licences travel with it', () => {
  it('the kit carries its VERSION', () => {
    expect(read(`${KIT}/VERSION`).trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('the fonts sit beside the full text of the SIL Open Font License 1.1', () => {
    expect(existsSync(`${KIT}/fonts/ibm-plex-sans-arabic-400-arabic.woff2`)).toBe(true);
    const ofl = read(`${KIT}/fonts/OFL.txt`);
    expect(ofl).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/);
    expect(ofl).toMatch(/PERMISSION & CONDITIONS/);
  });

  // The icons are drawn from Remix Icon (Remix Icon License 1.0). The text of that licence is NOT in the npm package and is never
  // written from memory (06-open-decisions.md §4, fact 14): the supervisor provides it as packages/zaki-ui/REMIX-ICON-LICENSE.txt.
  const remix = existsSync(`${KIT}/REMIX-ICON-LICENSE.txt`);
  it.runIf(remix)('the icons sit beside the text of Remix Icon License 1.0', () => {
    expect(read(`${KIT}/REMIX-ICON-LICENSE.txt`).length).toBeGreaterThan(200);
  });
  it.skipIf(remix)('TODO(supervisor): the text of «Remix Icon License 1.0» beside icons.svg — waiting for it', () => {
    expect(existsSync(`${KIT}/icons.svg`)).toBe(true);
  });

  it('the sync script copies both licence texts to what the browser is served', () => {
    const s = read('scripts/sync-kit.mjs');
    expect(s).toMatch(/fonts`, `\$\{to\}\/fonts`/);
    expect(s).toMatch(/REMIX-ICON-LICENSE\.txt/);
    expect(s).toMatch(/LICENSES\.md/);
  });
});
