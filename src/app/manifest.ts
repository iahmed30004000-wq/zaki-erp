import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return { name: 'الإدارة العامة', short_name: 'الإدارة', start_url: '/', display: 'standalone', dir: 'rtl', lang: 'ar', background_color: '#0b1220', theme_color: '#0b1220', icons: [] };
}
