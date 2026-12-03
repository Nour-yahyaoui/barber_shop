import Link from 'next/link';
export default function NotFound() {
  return (
    <main className="not-found">
      <img src="/brand/mark.svg" width="56" height="56" alt="barber" />
      <p>404 · Ce fauteuil est vide.</p>
      <h1>
        On vous remet
        <br />
        sur le bon chemin ?
      </h1>
      <Link className="button primary" href="/">
        Retour aux salons →
      </Link>
    </main>
  );
}
