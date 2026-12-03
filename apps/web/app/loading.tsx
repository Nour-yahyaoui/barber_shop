export default function Loading() {
  return (
    <main className="initial-loading">
      <img src="/brand/mark.svg" width="52" height="52" alt="barber" />
      <h2>On prépare votre fauteuil…</h2>
      <div className="skeleton" />
      <p>Les bonnes coupes méritent une petite seconde.</p>
    </main>
  );
}
