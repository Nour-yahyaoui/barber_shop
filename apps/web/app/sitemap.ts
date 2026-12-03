import type { MetadataRoute } from 'next';
import { shops } from '../../api/src/catalog';

const BASE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || 'https://barber-web-alpha-pixel-projects.vercel.app';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: BASE_URL,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 1,
    },
    ...shops.map((shop) => ({
      url: `${BASE_URL}/salons/${shop.slug}`,
      lastModified: new Date(),
      changeFrequency: 'weekly' as const,
      priority: 0.9,
    })),
  ];
}
