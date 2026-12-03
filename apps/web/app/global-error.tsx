'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="fr">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          background: '#faf8f5',
          color: '#1c1917',
          padding: '24px',
        }}
      >
        <main style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.5rem', marginBottom: 8 }}>
            Une erreur inattendue est survenue
          </h1>
          <p style={{ color: '#57534e', marginBottom: 20, fontSize: '0.95rem' }}>
            {error?.message || 'Impossible de charger cette page pour le moment.'}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              background: '#1c1917',
              color: '#faf8f5',
              border: 'none',
              borderRadius: 10,
              padding: '12px 20px',
              fontSize: '0.95rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Réessayer
          </button>
        </main>
      </body>
    </html>
  );
}
