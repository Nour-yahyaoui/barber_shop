import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
  title: { default: 'barber — Votre prochain bon moment', template: '%s · barber' },
  description:
    'Découvrez les barbiers de votre quartier, réservez simplement et avancez vers votre 10e coupe offerte. Pré-release de démonstration en Tunisie.',
  icons: { icon: '/brand/mark.svg', apple: '/brand/mark.svg' },
  robots: { index: false, follow: false },
  openGraph: {
    title: 'barber — Votre prochain bon moment',
    description: 'Un bon barbier. Un créneau. Et c’est vous, en mieux.',
    locale: 'fr_TN',
    type: 'website',
  },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
