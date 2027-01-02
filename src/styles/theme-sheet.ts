import { sanitizeTheme, themeByKey, themeCss } from './themes';

/**
 * The CSS that puts a theme on the page: written on :root by the layout, so the first paint is already right.
 * Day only (1/1/2027): `only light` also tells a phone in night mode not to darken the page by itself.
 */
export function themeSheet(key: string | null | undefined): string {
  return `:root{color-scheme:only light;${themeCss(themeByKey(sanitizeTheme(key)))}}`;
}
