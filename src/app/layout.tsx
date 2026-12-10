import type { Metadata, Viewport } from 'next';
import { currentUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { themeFor } from '@/core/layout/theme';
import { themeSheet } from '@/styles/theme-sheet';
import './globals.css';

export const metadata: Metadata = { title: 'الإدارة العامة', description: 'المخزون والتجميع والمحافظ والربح' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b1220' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const theme = user ? await themeFor(db, user) : null;
  return (
    <html lang="ar" dir="rtl">
      <head>
        {/* The vendored kit's font-face sheet, served from /zaki-ui (synced by scripts/sync-kit.mjs); not a bundled stylesheet. */}
        {/* eslint-disable-next-line @next/next/no-css-tags */}
        <link rel="stylesheet" href="/zaki-ui/fonts.css" />
        <style dangerouslySetInnerHTML={{ __html: themeSheet(theme) }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
