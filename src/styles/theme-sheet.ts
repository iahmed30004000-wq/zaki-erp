import { AUTO_DARK, AUTO_LIGHT, AUTO_THEME, DEFAULT_THEME, sanitizeTheme, themeByKey, themeCss } from './themes';

/**
 * The CSS that puts a theme on the page: written on :root by the layout, so the first paint is already right.
 * «تلقائي» is both palettes, the light one under `prefers-color-scheme: light`, resolved by the browser — no script, no flash.
 */
export function themeSheet(key: string | null | undefined): string {
  const k = sanitizeTheme(key ?? DEFAULT_THEME);
  if (k === AUTO_THEME) {
    const dark = themeByKey(AUTO_DARK);
    const light = themeByKey(AUTO_LIGHT);
    return `:root{color-scheme:dark;${themeCss(dark)}}@media (prefers-color-scheme: light){:root{color-scheme:light;${themeCss(light)}}}`;
  }
  const t = themeByKey(k);
  return `:root{color-scheme:${t.dark ? 'dark' : 'light'};${themeCss(t)}}`;
}
