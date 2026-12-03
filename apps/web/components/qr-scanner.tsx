'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
export function QrScanner({
  onRead,
  arabic,
}: {
  onRead: (token: string) => void;
  arabic: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!active) return;
    let cancelled = false,
      stream: MediaStream | undefined,
      frame = 0;
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unavailable');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const jsQR = (await import('jsqr')).default;
        const canvas = document.createElement('canvas'),
          context = canvas.getContext('2d', { willReadFrequently: true });
        const scan = () => {
          if (cancelled || !video.current || !context) return;
          if (video.current.readyState >= 2) {
            canvas.width = video.current.videoWidth;
            canvas.height = video.current.videoHeight;
            context.drawImage(video.current, 0, 0);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(pixels.data, pixels.width, pixels.height, {
              inversionAttempts: 'dontInvert',
            });
            if (code) {
              if (/^[A-Za-z0-9_-]{43}$/.test(code.data)) {
                onRead(code.data);
                setActive(false);
                return;
              }
              setError(
                arabic
                  ? 'هذا ليس رمز هدية barber صالحًا.'
                  : 'Ce QR n’est pas un code cadeau barber valide.',
              );
            }
          }
          frame = requestAnimationFrame(scan);
        };
        scan();
      } catch {
        if (!cancelled) {
          setError(
            arabic
              ? 'الكاميرا غير متاحة. اسمح بالوصول أو ألصق الرمز أدناه.'
              : 'Caméra indisponible. Autorisez son accès, ou collez le code ci-dessous.',
          );
          setActive(false);
        }
      }
    }
    start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [active, onRead, arabic]);
  return (
    <div className="camera-scanner">
      {active ? (
        <>
          <video
            ref={video}
            playsInline
            muted
            aria-label={arabic ? 'ماسح رمز الهدية' : 'Scanner de QR cadeau'}
          />
          <button type="button" className="button outline full" onClick={() => setActive(false)}>
            {arabic ? 'إيقاف الكاميرا' : 'Arrêter la caméra'}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="scan-placeholder camera-start"
          onClick={() => {
            setError('');
            setActive(true);
          }}
        >
          <Icon name="scan" size={55} />
          <strong>{arabic ? 'افتح الكاميرا' : 'Ouvrir la caméra'}</strong>
          <span>
            {arabic ? 'أو ألصق رمز التجربة أدناه' : 'Ou collez le code de test ci-dessous'}
          </span>
        </button>
      )}
      {error && (
        <p className="small-note" role="status">
          {error}
        </p>
      )}
    </div>
  );
}
