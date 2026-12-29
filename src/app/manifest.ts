import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return { name: 'الإدارة العامة', short_name: 'الإدارة', start_url: '/', display: 'standalone', dir: 'rtl', lang: 'ar', background_color: '#F5F7FA', theme_color: '#F5F7FA', icons: [] };
}
