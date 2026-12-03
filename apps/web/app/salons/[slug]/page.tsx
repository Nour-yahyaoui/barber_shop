import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { shops, services } from '../../../../api/src/catalog';
import { Icon } from '@/components/icons';

type Salon = (typeof shops)[number];

/** Static catalog plus the salons owners opened from the dashboard. */
async function loadCatalog(): Promise<Salon[]> {
  const base = process.env.API_INTERNAL_URL;
  if (!base) return shops;
  try {
    const response = await fetch(`${base}/api/catalog`, { cache: 'no-store' });
    if (!response.ok) return shops;
    const data = (await response.json()) as { shops?: Salon[] };
    return data.shops?.length ? data.shops : shops;
  } catch {
    return shops;
  }
}
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const catalog = await loadCatalog();
  const shop = catalog.find((s) => s.slug === slug);
  if (!shop) {
    return { title: 'Salon introuvable | barber.' };
  }
  const title = `${shop.name} · ${shop.area} | barber.`;
  const description = `${shop.name} à ${shop.area} (${shop.address}). ${shop.tagline} Réservez votre coupe ou barbe en ligne sur barber.`;
  return {
    title,
    description,
    alternates: { canonical: `/salons/${shop.slug}` },
    openGraph: {
      title,
      description,
      siteName: 'barber.',
      type: 'website',
      url: `/salons/${shop.slug}`,
      images: [{ url: shop.image, alt: `${shop.name} — logo` }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [shop.image],
    },
    robots: { index: true, follow: true },
  };
}
export default async function Salon({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const catalog = await loadCatalog();
  const shop = catalog.find((s) => s.slug === slug);
  if (!shop) notFound();
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'HairSalon',
    name: shop.name,
    description: `${shop.tagline} — ${shop.area}`,
    image: shop.image,
    url: `https://barber-tn.vercel.app/salons/${shop.slug}`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: shop.address,
      addressLocality: shop.area,
      addressCountry: 'TN',
    },
    isPartOf: {
      '@type': 'WebSite',
      name: 'barber.',
      url: 'https://barber-tn.vercel.app',
    },
  };
  return (
    <main className="salon-detail">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Link className="brand" href="/">
        <img src="/brand/mark.svg" width="36" height="36" alt="" />
        <span>
          barber<span className="brand-dot">.</span>
        </span>
      </Link>
      <Link className="text-button" href="/">
        ← Tous les salons
      </Link>
      <div className="detail-image">
        <img src={shop.image} alt={`Illustration du salon ${shop.name}`} />
      </div>
      <div className="detail-grid">
        <div>
          <span className="eyebrow">VOTRE PROCHAIN BON MOMENT</span>
          <h1>{shop.name}</h1>
          <p className="detail-tagline">{shop.tagline}</p>
          <p className="detail-address">
            <Icon name="pin" size={17} />
            {shop.address}
          </p>
          <section className="detail-services">
            <h2>La carte du salon.</h2>
            {services.map((service) => (
              <div key={service.id}>
                <span>
                  <strong>{service.name}</strong>
                  <small>{service.minutes} minutes</small>
                </span>
                <strong>{service.minutes} min</strong>
              </div>
            ))}
          </section>
        </div>
        <aside>
          <h2>Un fauteuil pour vous.</h2>
          <p>Choisissez votre rituel et un créneau. Le reste, c’est un bon moment.</p>
          <Link className="button primary full" href={`/?shop=${shop.slug}`}>
            Réserver mon rendez-vous <Icon name="right" size={16} />
          </Link>
          <p className="small-note">
            <Icon name="gift" size={16} />9 séances payées, votre 10e coupe offerte.
          </p>
          <p className="small-note">
            Toutes les adresses, notes et disponibilités de cette pré-release sont illustratives.
            Aucun paiement n’est demandé.
          </p>
        </aside>
      </div>
      <div className="detail-faq">
        <h2>Avant de vous installer.</h2>
        <details>
          <summary>Comment réserver ?</summary>
          <p>
            Choisissez un service, puis un jour et un horaire. Continuez en démo client et
            confirmez. Votre barbier peut ensuite accepter votre demande dans sa démo.
          </p>
        </details>
        <details>
          <summary>Comment fonctionne la coupe offerte ?</summary>
          <p>
            Neuf tampons validés par le barbier débloquent un QR cadeau à usage unique. Chaque
            séance payée ou premier parrainage confirmé rapporte un tampon. La carte est propre à ce
            salon.
          </p>
        </details>
        <details>
          <summary>Dois-je payer en ligne ?</summary>
          <p>
            Non. Les prestations se règlent au salon. Dans cette pré-release, toutes les actions
            sont simulées : aucun paiement ni vraie réservation.
          </p>
        </details>
      </div>
    </main>
  );
}
