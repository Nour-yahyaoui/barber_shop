'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { Icon, type IconName } from './icons';
import { Bidi } from './bidi';
import { LoyaltyMap } from './loyalty-map';
import { QrScanner } from './qr-scanner';
import {
  api,
  ApiError,
  type AdminOverview,
  type Booking,
  type PaymentsPanel,
  type Plan,
  type Shop,
  type State,
} from '@/lib/api';

type Tab = 'discover' | 'bookings' | 'loyalty' | 'profile' | 'admin';
type Modal =
  | 'login'
  | 'booking'
  | 'rate'
  | 'invite'
  | 'reward'
  | 'scan'
  | 'subscription'
  | 'shop'
  | 'payment'
  | null;
const serviceNames: Record<string, string> = {
  cut: 'Coupe signature',
  beard: 'Taille de barbe',
  combo: 'Coupe + barbe',
};
const serviceArabic: Record<string, string> = {
  cut: 'قصّة مميزة',
  beard: 'تهذيب اللحية',
  combo: 'قصّ الشعر + اللحية',
};
const nextDate = () => {
  const d = new Date(Date.now() + 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Tunis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
};
const statusNames: Record<string, string> = {
  pending: 'En attente',
  accepted: 'Confirmé',
  completed: 'Terminée',
  cancelled: 'Annulé',
};
const statusArabic: Record<string, string> = {
  pending: 'بانتظار التأكيد',
  accepted: 'مؤكد',
  completed: 'مكتملة',
  cancelled: 'ملغى',
};
function Dialog({
  title,
  children,
  onClose,
}: {
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      el?.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      className="dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <h2 id="dialog-title">{title}</h2>
          <button className="icon-button" aria-label="Fermer / إغلاق" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
/** Phone screenshots are huge; a receipt only needs to stay readable. */
async function shrinkImage(dataUrl: string): Promise<string> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('image'));
    element.src = dataUrl;
  });
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d');
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export default function BarberApp() {
  const [lang, setLang] = useState<'fr' | 'ar'>('fr');
  const [dark, setDark] = useState(false);
  const [tab, setTab] = useState<Tab>('discover');
  const [modal, setModal] = useState<Modal>(null);
  const [shopName, setShopName] = useState('');
  const [shopArea, setShopArea] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [plan, setPlan] = useState<Plan['id']>('month');
  const [payMethod, setPayMethod] = useState<'d17' | 'cash'>('d17');
  const [payNote, setPayNote] = useState('');
  const [receipt, setReceipt] = useState<{
    name: string;
    preview: string;
    base64: string;
    contentType: string;
  } | null>(null);
  const [payments, setPayments] = useState<PaymentsPanel | null>(null);
  const [adminData, setAdminData] = useState<AdminOverview | null>(null);
  const [adminFilter, setAdminFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>(
    'pending',
  );
  const [adminNote, setAdminNote] = useState('');
  const [settingsForm, setSettingsForm] = useState({
    d17Number: '',
    rib: '',
    accountName: '',
    note: '',
  });
  const [state, setState] = useState<State | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [favorites, setFavorites] = useState<string[]>([]);
  const [selected, setSelected] = useState<Shop | null>(null);
  const [service, setService] = useState('cut');
  const [date, setDate] = useState(nextDate);
  const [time, setTime] = useState('14:30');
  const [rating, setRating] = useState(5);
  const [ratedBooking, setRatedBooking] = useState<Booking | null>(null);
  const [qr, setQr] = useState('');
  const [qrExpires, setQrExpires] = useState(0);
  const [qrRemaining, setQrRemaining] = useState(0);
  const [scanToken, setScanToken] = useState('');
  const [agendaFilter, setAgendaFilter] = useState('all');
  const [visibleCount, setVisibleCount] = useState(6);
  const [showLocation, setShowLocation] = useState(false);
  const [location, setLocation] = useState('Tunis');
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const ar = lang === 'ar';
  const s = (fr: string, arabic: string) => (ar ? arabic : fr);
  const t = (fr: string, arabic: string) => <Bidi text={s(fr, arabic)} />;
  const barber = state?.role === 'barber';
  const locked = barber && !state?.paid;
  const bookingPage = useRef(1);
  const refresh = useCallback(async () => {
    try {
      const data = await api<State>(`/state?page=${bookingPage.current}`);
      setState(data);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setState(null);
      else setError(e instanceof Error ? e.message : 'Connexion interrompue. Réessayez.');
    }
  }, []);
  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setCatalogError(false);
    try {
      const data = await api<{ shops: Shop[] }>('/catalog');
      setShops(data.shops);
    } catch {
      setCatalogError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    loadCatalog();
    refresh();
    const savedLang = localStorage.getItem('barber-language');
    if (savedLang === 'ar') setLang('ar');
    const theme = localStorage.getItem('barber-theme');
    setDark(theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('barber-favorites') || '[]');
      if (Array.isArray(saved))
        setFavorites(saved.filter((id): id is string => typeof id === 'string').slice(0, 100));
    } catch {
      /* Ignore malformed non-authoritative preferences. */
    }
    const url = new URL(window.location.href);
    const ref = url.searchParams.get('invite');
    if (ref) {
      setToast(
        'Invitation reçue · démo : le parrainage sera validé après votre première séance payée.',
      );
    }
    const auth = url.searchParams.get('auth');
    if (auth) {
      if (auth === 'ok') setToast('Bienvenue ! Votre compte Google est connecté.');
      else {
        const reason = url.searchParams.get('reason') || '';
        setError(
          {
            state: 'La session de connexion a expiré. Réessayez.',
            cancelled: 'Connexion Google annulée.',
            exchange: 'Google n’a pas validé la connexion. Réessayez.',
            verify: 'La réponse de Google n’a pas pu être vérifiée. Réessayez.',
            unverified: 'Votre adresse e-mail Google n’est pas vérifiée.',
            disabled: 'La connexion Google n’est pas encore configurée.',
          }[reason] || 'La connexion Google a échoué. Réessayez.',
        );
      }
      url.searchParams.delete('auth');
      url.searchParams.delete('reason');
      window.history.replaceState({}, '', url.pathname + (url.search || ''));
    }
  }, [loadCatalog, refresh]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('barber-theme', dark ? 'dark' : 'light');
  }, [dark]);
  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('barber-language', lang);
  }, [lang]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 6000);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    if (!qrExpires) return;
    const update = () => setQrRemaining(Math.max(0, Math.ceil((qrExpires - Date.now()) / 1000)));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [qrExpires]);
  useEffect(() => {
    const id = setInterval(() => {
      if (state && document.visibilityState === 'visible') refresh();
    }, 20000);
    return () => clearInterval(id);
  }, [state, refresh]);
  useEffect(() => {
    if (!state || !shops.length) return;
    const pending = sessionStorage.getItem('barber-pending-shop');
    if (!pending) return;
    sessionStorage.removeItem('barber-pending-shop');
    const shop = shops.find((x) => x.slug === pending || x.id === pending);
    if (shop) {
      setSelected(shop);
      setService('cut');
      setTime(shop.next);
      setDate(nextDate());
      setModal('booking');
    }
  }, [state, shops]);
  useEffect(() => {
    if (!shops.length) return;
    const slug = new URL(window.location.href).searchParams.get('shop');
    if (slug) {
      const shop = shops.find((x) => x.slug === slug);
      if (shop) {
        setSelected(shop);
        setModal(state ? 'booking' : 'login');
      }
      history.replaceState({}, '', '/');
    }
  }, [shops, state]);
  async function action(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Une erreur est survenue.');
    } finally {
      setBusy(false);
    }
  }
  function open(m: Modal) {
    setError('');
    setModal(m);
  }
  function navigate(next: Tab) {
    setTab(next);
    setError('');
    setVisibleCount(6);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function startBooking(shop: Shop, wanted?: string) {
    setSelected(shop);
    setService(wanted ?? 'cut');
    setTime(shop.next);
    setDate(nextDate());
    if (!state) {
      // Survives the Google round-trip: the customer lands back in the slot picker.
      sessionStorage.setItem('barber-pending-shop', shop.slug);
      open('login');
      return;
    }
    open('booking');
  }
  const tnd = (millimes: number) =>
    `${new Intl.NumberFormat('fr-TN', { minimumFractionDigits: 3 }).format(millimes / 1000)} DT`;
  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setToast(s('Copié.', 'تم النسخ.'));
    } catch {
      setError(s('Copie impossible sur ce navigateur.', 'النسخ غير ممكن في هذا المتصفح.'));
    }
  }
  async function submitPayment() {
    if (!payments) return;
    if (payMethod === 'd17' && !receipt) {
      setError(s('Joignez la capture du paiement D17.', 'أرفق صورة دفع D17.'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/payments', {
        plan,
        method: payMethod,
        note: payNote,
        receipt:
          receipt && payMethod === 'd17'
            ? { contentType: receipt.contentType, dataBase64: receipt.base64 }
            : undefined,
      });
      setReceipt(null);
      setPayNote('');
      await refresh();
      await loadPayments();
      setToast(
        s(
          'Demande envoyée. L’administrateur vérifie votre paiement.',
          'تم إرسال الطلب. المسؤول يتحقق من دفعك.',
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : s('Envoi impossible.', 'تعذّر الإرسال.'));
    } finally {
      setBusy(false);
    }
  }
  async function decidePayment(id: string, decision: 'approve' | 'reject') {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/requests/${id}/${decision}`, { note: adminNote });
      setAdminNote('');
      await loadAdmin(adminFilter);
      await refresh();
      setToast(
        decision === 'approve'
          ? s('Paiement validé, abonnement prolongé.', 'تم تأكيد الدفع وتمديد الاشتراك.')
          : s('Demande refusée.', 'تم رفض الطلب.'),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : s('Action impossible.', 'تعذّرت العملية.'));
    } finally {
      setBusy(false);
    }
  }
  async function savePaymentSettings() {
    setBusy(true);
    setError('');
    try {
      await api('/admin/settings', settingsForm);
      await loadAdmin(adminFilter);
      setToast(s('Coordonnées de paiement enregistrées.', 'تم حفظ معلومات الدفع.'));
    } catch (e) {
      setError(e instanceof Error ? e.message : s('Enregistrement impossible.', 'تعذّر الحفظ.'));
    } finally {
      setBusy(false);
    }
  }
  const loadPayments = useCallback(async () => {
    try {
      const data = await api<PaymentsPanel>('/payments');
      setPayments(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Paiement indisponible.');
    }
  }, []);
  function openPayment() {
    setError('');
    setModal('payment');
    void loadPayments();
  }
  async function readReceipt(file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError(s('Image JPEG, PNG ou WebP uniquement.', 'صورة JPEG أو PNG أو WebP فقط.'));
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setError(s('Le reçu doit faire moins de 3 Mo.', 'يجب أن يكون الإيصال أقل من 3 ميغابايت.'));
      return;
    }
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(file);
    });
    const dataUrl = raw.length > 2_400_000 ? await shrinkImage(raw) : raw;
    if (dataUrl.length > 4_200_000) {
      setError(s('Image trop lourde, reprenez la capture.', 'الصورة كبيرة جدًا، أعد التقاطها.'));
      return;
    }
    setError('');
    setReceipt({
      name: file.name,
      preview: dataUrl,
      base64: dataUrl.split(',')[1] || '',
      contentType: dataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
    });
  }
  const loadAdmin = useCallback(async (status: typeof adminFilter) => {
    try {
      const data = await api<AdminOverview>(`/admin/overview?status=${status}`);
      setAdminData(data);
      setSettingsForm({
        d17Number: data.details.d17Number,
        rib: data.details.rib,
        accountName: data.details.accountName,
        note: data.details.note,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tableau de bord indisponible.');
    }
  }, []);
  useEffect(() => {
    if (tab !== 'admin' || !state?.admin) return;
    void loadAdmin(adminFilter);
  }, [tab, state?.admin, adminFilter, loadAdmin]);
  async function switchMode(mode: 'customer' | 'barber') {
    if (!state || state.role === mode) return;
    await action(async () => {
      await api('/mode', { mode });
      bookingPage.current = 1;
      await refresh();
      setTab(mode === 'barber' ? 'bookings' : 'discover');
      setToast(
        mode === 'barber'
          ? s('Espace salon : votre agenda.', 'فضاء الصالون: أجندتك.')
          : s('Espace client : réservez quand vous voulez.', 'فضاء العميل: احجز وقتما تشاء.'),
      );
    });
  }
  async function logout() {
    await action(async () => {
      await api('/auth/logout', {});
      setState(null);
      setTab('discover');
      setToast(s('Vous êtes déconnecté.', 'تم تسجيل الخروج.'));
    });
  }
  async function login(role: 'customer' | 'barber') {
    bookingPage.current = 1;
    await action(async () => {
      await api('/auth/demo', { role });
      await refresh();
      setTab(role === 'barber' ? 'bookings' : 'discover');
      setModal(selected && role === 'customer' ? 'booking' : null);
      setToast(
        s(
          'Bienvenue dans votre démo. Rien ne sera facturé.',
          'مرحبًا بك في العرض التجريبي. لا توجد أي رسوم.',
        ),
      );
    });
  }
  function toggleFavorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
    setFavorites(next);
    localStorage.setItem('barber-favorites', JSON.stringify(next));
  }
  const filteredShops = shops.filter(
    (shop) =>
      (location === 'Tunis' || shop.area === location) &&
      (!query || `${shop.name} ${shop.area}`.toLowerCase().includes(query.toLowerCase())) &&
      (category === 'all' ||
        category === 'available' ||
        (category === 'favorites' ? favorites.includes(shop.id) : shop.category === category)),
  );
  const myBookings = state?.bookings || [];
  const upcoming = myBookings.filter((b) => ['pending', 'accepted'].includes(b.status));
  const balance = state?.stamps ?? 4;
  const navItems: { id: Tab; icon: IconName; label: string; arabic: string }[] = barber
    ? [
        { id: 'bookings', icon: 'calendar', label: 'Mon agenda', arabic: 'مواعيدي' },
        { id: 'discover', icon: 'users', label: 'La communauté', arabic: 'المجتمع' },
        { id: 'loyalty', icon: 'gift', label: 'Fidélité', arabic: 'الوفاء' },
        { id: 'profile', icon: 'user', label: 'Mon salon', arabic: 'صالوني' },
      ]
    : [
        { id: 'discover', icon: 'search', label: 'Explorer', arabic: 'اكتشف' },
        { id: 'bookings', icon: 'calendar', label: 'Rendez-vous', arabic: 'المواعيد' },
        { id: 'loyalty', icon: 'gift', label: 'Mes récompenses', arabic: 'مكافآتي' },
        { id: 'profile', icon: 'user', label: 'Mon profil', arabic: 'حسابي' },
      ];
  if (state?.admin)
    navItems.push({ id: 'admin', icon: 'shield', label: 'Administration', arabic: 'الإدارة' });
  function loyaltyCard(large = false) {
    return (
      <section className={`loyalty-card ${large ? 'large' : ''}`}>
        <div className="loyalty-top">
          <span className="eyebrow">{t('LE CLUB DES BIEN COIFFÉS', 'نادي الأناقة')}</span>
          <span className="mini-icon">
            <Icon name="scissors" size={17} />
          </span>
        </div>
        <h2>{t('La fidélité vous va bien.', 'الوفاء يليق بك.')}</h2>
        <p>
          {state
            ? t(
                `Plus que ${Math.max(0, 9 - balance)} tampons avant votre coupe offerte.`,
                `${Math.max(0, 9 - balance)} أختام فقط وتربح حلاقة مجانية.`,
              )
            : t('9 visites. La 10e, c’est pour nous.', '9 زيارات، والعاشرة علينا.')}
        </p>
        <LoyaltyMap stamps={balance} compact={!large} arabic={ar} />
        <div className="loyalty-bottom">
          <div>
            <strong>
              {Math.min(balance, 9)}
              <span> / 9</span>
            </strong>
            <small>
              {t(
                state ? 'tampons collectionnés' : 'exemple de progression',
                state ? 'أختام جمعتها' : 'مثال على التقدم',
              )}
            </small>
          </div>
          <span className="reward-pill">
            <Icon name="gift" size={14} />
            {t('10e offerte', 'العاشرة هدية')}
          </span>
        </div>
        {large && (
          <>
            <p className="small-note">
              <Icon name="shield" size={15} />
              {t(
                'Validé par votre barbier. Jamais par votre navigateur.',
                'يثبّتها حلّاقك، وليس متصفحك.',
              )}
            </p>
            <button
              className="button primary full"
              disabled={busy}
              onClick={() =>
                state
                  ? action(async () => {
                      if (balance < 9) {
                        setToast(
                          s(
                            'Chaque visite payée ou premier parrainage validé vous rapproche du cadeau.',
                            'كل زيارة مدفوعة أو إحالة مؤكدة تقرّبك من الهدية.',
                          ),
                        );
                        return;
                      }
                      const data = await api<{ token: string; expiresIn: number }>(
                        '/rewards/issue',
                        {},
                      );
                      setScanToken(data.token);
                      setQr(
                        await QRCode.toDataURL(data.token, {
                          width: 280,
                          margin: 2,
                          color: { dark: '#272824', light: '#ffffff' },
                        }),
                      );
                      setQrExpires(Date.now() + data.expiresIn * 1000);
                      open('reward');
                    })
                  : open('login')
              }
            >
              <Icon name={balance >= 9 ? 'qr' : 'gift'} />
              {t(
                balance >= 9 ? 'Afficher mon QR cadeau' : 'Comment gagner mes tampons ?',
                balance >= 9 ? 'عرض رمز الهدية' : 'كيف أجمع الأختام؟',
              )}
            </button>
          </>
        )}
      </section>
    );
  }
  function guestGate(title: string, arabic: string) {
    return (
      <div className="empty-state">
        <span className="empty-icon">
          <Icon name="scissors" size={34} />
        </span>
        <h2>{t(title, arabic)}</h2>
        <p>
          {t(
            'Un seul compte, vos barbiers préférés et tous vos petits privilèges.',
            'حساب واحد، حلّاقوك المفضلون وكل امتيازاتك.',
          )}
        </p>
        <button className="button primary" onClick={() => open('login')}>
          {t('Continuer avec Google', 'المتابعة باستخدام Google')}
          <Icon name="right" size={17} />
        </button>
        <button className="text-button" onClick={() => open('login')}>
          {t('Ou explorer la démo sans compte', 'أو جرّب بدون حساب')}
        </button>
      </div>
    );
  }
  function lockScreen() {
    return (
      <div className="locked-panel">
        <span className="empty-icon">
          <Icon name="lock" size={30} />
        </span>
        <span className="eyebrow">{t('VOTRE SALON, BIENTÔT ICI', 'صالونك هنا قريبًا')}</span>
        <h2>{t('Tout est prêt. Il ne manque que vous.', 'كل شيء جاهز. لم يبقَ سواك.')}</h2>
        <p>
          {state?.demo || !state
            ? t(
                'Activez votre abonnement pour recevoir des réservations, gérer votre agenda et fidéliser vos clients.',
                'فعّل اشتراكك لاستقبال الحجوزات وإدارة مواعيدك ومكافأة عملائك.',
              )
            : t(
                'Votre abonnement a expiré. Réglez-le par D17 ou en espèces, l’administrateur valide et votre agenda repart.',
                'انتهى اشتراكك. ادفعه عبر D17 أو نقدًا، يؤكد المسؤول وتعود أجندتك للعمل.',
              )}
        </p>
        <button
          className="button primary"
          onClick={() => (state?.demo || !state ? open('subscription') : openPayment())}
        >
          {state?.demo || !state
            ? t('Découvrir mon espace', 'اكتشف مساحتك')
            : t('Détails de paiement', 'تفاصيل الدفع')}
          <Icon name="right" size={16} />
        </button>
        <small>
          <Icon name="shield" size={14} />
          {t(
            'Accès vérifié côté serveur, sur chaque action.',
            'يتم التحقق من الصلاحيات على الخادم لكل إجراء.',
          )}
        </small>
      </div>
    );
  }

  return (
    <div className={`app ${ar ? 'arabic' : ''}`}>
      <a className="skip-link" href="#main">
        Aller au contenu / انتقل للمحتوى
      </a>
      <div className="demo-strip">
        <span className="demo-dot" />
        {t('Un petit aperçu. Une grande envie de revenir.', 'لمحة صغيرة، ورغبة كبيرة في العودة.')}
        <span className="demo-label">{t('BARBER · TUNISIE', 'حلاق · تونس')}</span>
      </div>
      <header className="header">
        <div className="header-inner">
          <button
            className="brand"
            onClick={() => navigate('discover')}
            aria-label="barber, accueil"
          >
            <img src="/brand/mark.svg" alt="" width="37" height="37" />
            <span>
              barber<span className="brand-dot">.</span>
            </span>
          </button>
          <nav className="desktop-nav" aria-label={s('Navigation principale', 'التنقل الرئيسي')}>
            {navItems.map((n) => (
              <button
                key={n.id}
                className={tab === n.id ? 'active' : ''}
                onClick={() => navigate(n.id)}
              >
                <Icon name={n.icon} size={17} />
                {t(n.label, n.arabic)}
                {locked && n.id !== 'discover' && <Icon name="lock" size={12} />}
              </button>
            ))}
          </nav>
          <div className="header-actions">
            {state?.admin && (
              <button
                className="admin-shortcut"
                onClick={() => navigate('admin')}
                aria-label={s('Tableau de bord administrateur', 'لوحة الإدارة')}
              >
                <Icon name="shield" size={16} />
                <span>{t('Admin', 'الإدارة')}</span>
              </button>
            )}
            {state && (
              <div
                className="space-switch"
                role="group"
                aria-label={s('Espace actif', 'الفضاء الحالي')}
              >
                <button
                  className={barber ? '' : 'active'}
                  aria-pressed={!barber}
                  disabled={busy}
                  onClick={() => switchMode('customer')}
                >
                  <Icon name="user" size={14} />
                  {t('Client', 'عميل')}
                </button>
                <button
                  className={barber ? 'active' : ''}
                  aria-pressed={barber}
                  disabled={busy}
                  onClick={() => switchMode('barber')}
                >
                  <Icon name="scissors" size={14} />
                  {t('Salon', 'صالون')}
                </button>
              </div>
            )}
            <button
              className="language-button"
              onClick={() => setLang(ar ? 'fr' : 'ar')}
              aria-label={ar ? 'Passer en français' : 'العربية'}
            >
              <Icon name="globe" size={17} />
              <span>{ar ? 'FR' : 'عربي'}</span>
            </button>
            <button
              className="icon-button theme-toggle"
              aria-label={s(
                dark ? 'Activer le thème clair' : 'Activer le thème sombre',
                dark ? 'الوضع الفاتح' : 'الوضع الداكن',
              )}
              onClick={() => setDark(!dark)}
            >
              <Icon name={dark ? 'sun' : 'moon'} size={19} />
            </button>
            {state ? (
              <button
                className="avatar-button"
                onClick={() => navigate('profile')}
                aria-label={s('Mon profil', 'حسابي')}
              >
                {(state.profile?.name || (barber ? 'K' : 'Y')).slice(0, 1).toUpperCase()}
                <span className="avatar-online" />
              </button>
            ) : (
              <button className="login-small" onClick={() => open('login')}>
                {t('Se connecter', 'دخول')}
                <Icon name="right" size={15} />
              </button>
            )}
          </div>
        </div>
      </header>
      <main id="main" className="main">
        {state && (
          <div className="session-ribbon">
            <span>
              <span className="live-dot" />
              {state.profile
                ? t(
                    `Connecté avec Google · ${state.profile.name}`,
                    `متصل عبر Google · ${state.profile.name}`,
                  )
                : t(
                    `Mode démo ${barber ? 'barbier' : 'client'} · session privée · aucune donnée réelle`,
                    `عرض تجريبي ${barber ? 'للحلّاق' : 'للعميل'} · بيانات غير حقيقية`,
                  )}
            </span>
            {state.profile ? (
              <button className="ribbon-logout" onClick={() => logout()}>
                {t('Se déconnecter', 'تسجيل الخروج')}
                <Icon name="right" size={13} />
              </button>
            ) : (
              <button
                onClick={() => {
                  setSelected(null);
                  open('login');
                }}
              >
                {t('Changer de rôle', 'تبديل الدور')}
                <Icon name="right" size={13} />
              </button>
            )}
          </div>
        )}
        {tab === 'discover' && (
          <>
            <div className="page-meta">
              <div className="location-wrap">
                <button
                  className="location"
                  onClick={() => setShowLocation(!showLocation)}
                  aria-expanded={showLocation}
                >
                  <Icon name="pin" size={17} />
                  <strong>
                    <Bidi text={location} />
                  </strong>
                  <span>, {t('Tunisie', 'تونس')}</span>
                  <Icon name="chevron" size={14} />
                </button>
                {showLocation && (
                  <div className="location-menu">
                    {['Tunis', 'La Marsa', 'Les Berges du Lac', 'Centre-ville'].map((l) => (
                      <button
                        key={l}
                        onClick={() => {
                          setLocation(l);
                          setShowLocation(false);
                        }}
                      >
                        {l}
                        {location === l && <Icon name="check" size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="availability-note">
                <span className="live-dot" />
                {t('Votre quartier a du style', 'حيّك عنده أناقة')}
              </span>
            </div>
            <div className="home-layout">
              <div className="home-left">
                <section className="barber-hero-card">
                  <img
                    className="hero-bg"
                    src="/images/hero-barber.jpg"
                    alt={s('Salon de barbier moderne', 'صالون حلاقة عصري')}
                  />
                  <div className="barber-hero-content">
                    <span className="barber-hero-eyebrow">
                      {t('COUPE · STYLE · CONFIANCE', 'حلاقة · أناقة · ثقة')}
                    </span>
                    <h1 className="barber-hero-title">
                      {t('Votre style,', 'أناقتك،')}
                      <br />
                      <span>{t('notre priorité.', 'أولويتنا.')}</span>
                    </h1>
                    <p className="barber-hero-sub">
                      {t(
                        'Une expérience barber unique, avec des professionnels passionnés et un service haut de gamme.',
                        'تجربة حلاقة فريدة مع محترفين شغوفين وخدمة راقية.',
                      )}
                    </p>
                    <div className="barber-hero-actions">
                      <button
                        className="barber-btn-red"
                        onClick={() =>
                          document
                            .getElementById('salons')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }
                      >
                        {t('Réserver maintenant', 'احجز الآن')}
                        <Icon name="right" size={16} />
                      </button>
                      <button
                        className="barber-btn-outline"
                        onClick={() =>
                          document
                            .getElementById('services-showcase')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }
                      >
                        {t('Découvrir nos services', 'اكتشف خدماتنا')}
                      </button>
                    </div>
                  </div>
                  <span className="hero-photo-label">
                    <Icon name="pin" size={12} />
                    La Marsa, Tunis
                  </span>
                  <div className="floating-note">
                    <span className="note-star">✳</span>
                    <span>
                      {t('Bonne coupe.', 'قصّة مميزة.')}
                      <br />
                      <strong>{t('Bonne journée.', 'يوم أجمل.')}</strong>
                    </span>
                  </div>
                </section>
                <div
                  id="services-showcase"
                  className="barber-services-row"
                  style={{ marginTop: 18 }}
                >
                  <div>
                    <span className="eyebrow">
                      <span className="tiny-rule" />
                      {t('Nos services', 'خدماتنا')}
                    </span>
                    <h2 style={{ fontSize: '1.35rem', margin: '6px 0 8px' }}>
                      {t('Plus qu’une coupe,', 'أكثر من مجرد حلاقة،')}{' '}
                      <span style={{ color: '#b91c1c' }}>
                        {t('un style de vie.', 'أسلوب حياة.')}
                      </span>
                    </h2>
                    <p style={{ fontSize: '0.88rem', opacity: 0.8 }}>
                      {t(
                        'Découvrez nos services et trouvez celui qui vous correspond.',
                        'اكتشف خدماتنا واختر ما يناسبك.',
                      )}
                    </p>
                  </div>
                  <div className="barber-service-card">
                    <img
                      src="/images/service-cut.jpg"
                      alt={s('Coupe classique', 'حلاقة كلاسيكية')}
                    />
                    <strong>{t('Coupe classique', 'حلاقة كلاسيكية')}</strong>
                    <small>{t('30 min', '30 دقيقة')}</small>
                  </div>
                  <div className="barber-service-card">
                    <img
                      src="/images/service-beard.jpg"
                      alt={s('Taille de barbe', 'تشذيب اللحية')}
                    />
                    <strong>{t('Taille de barbe', 'تشذيب اللحية')}</strong>
                    <small>{t('20 min', '20 دقيقة')}</small>
                  </div>
                  <div className="barber-service-card">
                    <img src="/images/service-style.jpg" alt={s('Coiffure stylée', 'تصفيف عصري')} />
                    <strong>{t('Coiffure stylée', 'تصفيف عصري')}</strong>
                    <small>{t('30 min', '30 دقيقة')}</small>
                  </div>
                  <div className="barber-service-card">
                    <img
                      src="/images/service-facial.jpg"
                      alt={s('Soin du visage', 'العناية بالبشرة')}
                    />
                    <strong>{t('Soin du visage', 'العناية بالبشرة')}</strong>
                    <small>{t('30 min', '30 دقيقة')}</small>
                  </div>
                </div>
                <div className="benefits">
                  <span>
                    <Icon name="calendar" size={16} />
                    {t('Réservez en deux gestes', 'احجز بخطوتين')}
                  </span>
                  <span>
                    <Icon name="gift" size={16} />
                    {t('La 10e coupe offerte', 'الحلاقة العاشرة هدية')}
                  </span>
                  <span>
                    <Icon name="heart" size={16} />
                    {t('Les talents du quartier', 'مواهب الحيّ')}
                  </span>
                </div>
              </div>
              <aside className="home-aside">
                {loyaltyCard()}
                <button className="loyalty-link" onClick={() => navigate('loyalty')}>
                  {t('Découvrir mes privilèges', 'اكتشف امتيازاتك')}
                  <Icon name="right" size={15} />
                </button>
              </aside>
            </div>
            <section id="salons" className="salons-section">
              <div className="section-heading">
                <div>
                  <div className="eyebrow subtle">
                    {t('UNE BONNE ADRESSE, ÇA CHANGE TOUT', 'عنوان مميز يصنع الفرق')}
                  </div>
                  <h2>{t('Trouvez votre fauteuil.', 'اعثر على كرسيك.')}</h2>
                </div>
                <span className="result-count">
                  {t(
                    `${filteredShops.length} salons à découvrir`,
                    `${filteredShops.length} صالونات لاكتشافها`,
                  )}
                </span>
              </div>
              <div className="discovery-tools">
                <div className="filter-chips">
                  {[
                    { id: 'all', fr: 'Tous les salons', ar: 'كل الصالونات', icon: 'scissors' },
                    { id: 'signature', fr: 'Coupe signature', ar: 'قصّة مميزة' },
                    { id: 'premium', fr: 'Le petit luxe', ar: 'لمسة فخامة' },
                    { id: 'favorites', fr: 'Mes favoris', ar: 'المفضلة', icon: 'heart' },
                  ].map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setCategory(c.id)}
                      className={`chip ${category === c.id ? 'selected' : ''}`}
                      aria-pressed={category === c.id}
                    >
                      {c.icon && <Icon name={c.icon as IconName} size={15} />}
                      <span>{t(c.fr, c.ar)}</span>
                    </button>
                  ))}
                </div>
                <label className="search-field">
                  <Icon name="search" size={17} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={s('Un salon, un quartier…', 'صالون، حيّ…')}
                    aria-label={s('Rechercher un salon', 'ابحث عن صالون')}
                  />
                  {query && (
                    <button
                      className="clear-search"
                      onClick={() => setQuery('')}
                      aria-label="Effacer / مسح"
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </label>
              </div>
              {loading ? (
                <div className="shop-grid" aria-live="polite">
                  {[1, 2, 3].map((i) => (
                    <div className="shop-skeleton" key={i}>
                      <div className="skeleton image-skeleton" />
                      <div className="skeleton text-skeleton" />
                      <p>{t('On affûte les ciseaux…', 'نجهّز المقصّ…')}</p>
                    </div>
                  ))}
                </div>
              ) : catalogError ? (
                <div className="empty-state">
                  <Icon name="scissors" size={32} />
                  <h3>{t('Le salon se réveille…', 'الصالون يستيقظ…')}</h3>
                  <p>
                    {t(
                      'La connexion prend une petite pause, pas votre style.',
                      'الاتصال يأخذ استراحة صغيرة، وليس أناقتك.',
                    )}
                  </p>
                  <button className="button primary" onClick={loadCatalog}>
                    {t('Réessayer', 'حاول مجددًا')}
                  </button>
                </div>
              ) : filteredShops.length === 0 ? (
                <div className="empty-state compact-empty">
                  <Icon name="search" size={28} />
                  <h3>
                    {t('Pas de fauteuil par ici… pour le moment.', 'لا توجد نتائج هنا… حاليًا.')}
                  </h3>
                  <button
                    className="text-button"
                    onClick={() => {
                      setQuery('');
                      setCategory('all');
                      setLocation('Tunis');
                    }}
                  >
                    {t('Voir tous les salons', 'عرض كل الصالونات')}
                  </button>
                </div>
              ) : (
                <div className="shop-grid">
                  {filteredShops.map((shop, i) => (
                    <article className="shop-card" key={shop.id}>
                      <div className={`shop-image shop-image-${i}`}>
                        <Link
                          href={`/salons/${shop.slug}`}
                          aria-label={s(`Découvrir ${shop.name}`, `اكتشف ${shop.name}`)}
                        >
                          <img
                            src={shop.image}
                            alt={`${shop.name} · ${s('image illustrative', 'صورة توضيحية')}`}
                            loading="lazy"
                          />
                        </Link>
                        <span className="shop-badge">
                          <span className="live-dot" />
                          {t('Créneaux demain', 'مواعيد غدًا')}
                        </span>
                        <button
                          className={`favorite-button ${favorites.includes(shop.id) ? 'is-favorite' : ''}`}
                          onClick={() => toggleFavorite(shop.id)}
                          aria-label={s(
                            favorites.includes(shop.id)
                              ? 'Retirer des favoris'
                              : 'Ajouter aux favoris',
                            favorites.includes(shop.id) ? 'إزالة من المفضلة' : 'أضف للمفضلة',
                          )}
                          aria-pressed={favorites.includes(shop.id)}
                        >
                          <Icon name="heart" size={18} />
                        </button>
                      </div>
                      <div className="shop-content">
                        <div className="shop-title-row">
                          <Link href={`/salons/${shop.slug}`}>
                            <h3>{shop.name}</h3>
                          </Link>
                          <span className="rating">
                            <Icon name="star" size={13} />
                            <strong>{shop.rating.toFixed(1)}</strong>
                            <small>({shop.reviews})</small>
                          </span>
                        </div>
                        <div className="shop-address">
                          <Icon name="pin" size={13} />
                          <span>{shop.area}, Tunis</span>
                          <span className="dot-divider">·</span>
                          <span>{t('Barbier', 'حلّاق')}</span>
                        </div>
                        <div className="shop-tags">
                          <span>
                            {t(
                              shop.id === 'maison'
                                ? 'Savoir-faire & détente'
                                : shop.id === 'coin'
                                  ? 'L’adresse des habitués'
                                  : 'Le coup de cœur du quartier',
                              shop.id === 'maison'
                                ? 'حرفية واسترخاء'
                                : shop.id === 'coin'
                                  ? 'عنوان الأوفياء'
                                  : 'المفضل في الحيّ',
                            )}
                          </span>
                        </div>
                        <div className="shop-card-bottom">
                          <div>
                            <strong>{shop.minutes} min</strong>
                            <small>{t('la coupe', 'للقصّة')}</small>
                          </div>
                          <button className="book-button" onClick={() => startBooking(shop)}>
                            {t('Réserver', 'احجز')}
                            <Icon name="arrow" size={17} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
            <section className="referral-banner">
              <div className="referral-drawing" aria-hidden="true">
                <Icon name="users" size={39} />
                <span>+1</span>
              </div>
              <div>
                <span className="eyebrow">
                  {t('LES BONS PLANS, C’EST ENTRE AMIS', 'الأشياء الحلوة بين الأصحاب')}
                </span>
                <h3>{t('Un ami bien coiffé. Un tampon de gagné.', 'صديق أنيق، وختم جديد لك.')}</h3>
                <p>
                  {t(
                    'Invitez un ami. Sa première séance payée vous rapproche de votre coupe offerte.',
                    'ادعُ صديقًا. زيارته الأولى المدفوعة تقرّبك من حلاقتك المجانية.',
                  )}
                </p>
              </div>
              <button className="button outline" onClick={() => open(state ? 'invite' : 'login')}>
                {t('Inviter un ami', 'ادعُ صديقًا')}
                <Icon name="arrow" size={17} />
              </button>
            </section>
            {barber && (
              <section className="community-note">
                <Icon name="shield" size={20} />
                <div>
                  <h3>{t('Le quartier bouge, votre salon aussi.', 'الحيّ يتحرك، وصالونك أيضًا.')}</h3>
                  <p>
                    {t(
                      'Cet aperçu utilise uniquement des exemples. Aucune identité ni réservation d’un autre salon n’est partagée.',
                      'هذا العرض يستخدم أمثلة فقط. لا نشارك هويات أو حجوزات الصالونات الأخرى.',
                    )}
                  </p>
                  <span className="demo-tag">
                    {t(
                      'ACTIVITÉ SIMULÉE · PAS UN COMPTEUR EN DIRECT',
                      'نشاط توضيحي · ليس بثًا مباشرًا',
                    )}
                  </span>
                  <ul className="activity-examples">
                    {[
                      s('Une réservation confirmée · La Marsa', 'حجز مؤكد · المرسى'),
                      s('Une séance terminée · Centre-ville', 'جلسة مكتملة · وسط المدينة'),
                      s('Un créneau réservé · Les Berges du Lac', 'موعد محجوز · ضفاف البحيرة'),
                    ].map((activity, i) => (
                      <li key={i}>
                        <span className="live-dot" />
                        <Bidi text={activity} />
                        <small>{t('Exemple', 'مثال')}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
          </>
        )}
        {tab === 'bookings' && (
          <>
            <div className="view-heading">
              <span className="eyebrow">
                {t(
                  barber ? 'UNE BELLE JOURNÉE AU SALON' : 'DU TEMPS POUR VOUS',
                  barber ? 'يوم جميل في الصالون' : 'وقت لك',
                )}
              </span>
              <h1>
                {t(
                  barber ? 'À vos ciseaux, Karim.' : 'Vos prochains bons moments.',
                  barber ? 'المقصّ بيدك، كريم.' : 'لحظاتك الجميلة القادمة.',
                )}
              </h1>
              <p>
                {t(
                  barber
                    ? 'Un agenda clair. Des clients bien accueillis.'
                    : 'Vos rendez-vous, sans les allers-retours.',
                  barber ? 'مواعيد واضحة، وترحيب أحلى.' : 'كل مواعيدك في مكان واحد.',
                )}
              </p>
            </div>
            {!state ? (
              guestGate('Votre fauteuil vous attend.', 'كرسيك ينتظرك.')
            ) : locked ? (
              lockScreen()
            ) : (
              <>
                {barber && (
                  <>
                    <div className="barber-stats">
                      <div>
                        <Icon name="calendar" />
                        <strong>{myBookings.filter((b) => b.status !== 'cancelled').length}</strong>
                        <span>{t('rendez-vous de démo', 'مواعيد تجريبية')}</span>
                      </div>
                      <div>
                        <Icon name="clock" />
                        <strong>{myBookings.filter((b) => b.status === 'pending').length}</strong>
                        <span>{t('à confirmer', 'للتأكيد')}</span>
                      </div>
                      <div>
                        <Icon name="check" />
                        <strong>{myBookings.filter((b) => b.status === 'completed').length}</strong>
                        <span>{t('séances terminées', 'جلسات مكتملة')}</span>
                      </div>
                      <button
                        onClick={() => {
                          setScanToken('');
                          open('scan');
                        }}
                      >
                        <Icon name="scan" size={25} />
                        <strong>{t('Scanner', 'مسح')}</strong>
                        <span>{t('un QR cadeau', 'رمز هدية')}</span>
                      </button>
                    </div>
                    <div className="barber-toolbar">
                      <span className="status-online">
                        <span className="live-dot" />
                        {state.shop
                          ? `${state.shop.name} · ${state.shop.role === 'staff' ? s('équipe', 'الفريق') : s('propriétaire', 'المالك')}`
                          : t('Votre salon bientôt ici', 'صالونك قريبًا هنا')}
                      </span>
                      <button
                        className="text-button"
                        onClick={() =>
                          action(async () => {
                            await refresh();
                            setToast(s('Agenda actualisé.', 'تم تحديث المواعيد.'));
                          })
                        }
                      >
                        {t('Actualiser', 'تحديث')}
                      </button>
                    </div>
                  </>
                )}
                <div className="booking-filters">
                  {['all', 'pending', 'accepted', 'completed', 'cancelled'].map((f) => (
                    <button
                      key={f}
                      className={`chip ${agendaFilter === f ? 'selected' : ''}`}
                      onClick={() => setAgendaFilter(f)}
                    >
                      {f === 'all' ? (
                        t('Tous', 'الكل')
                      ) : (
                        <Bidi text={(ar ? statusArabic : statusNames)[f]} />
                      )}
                    </button>
                  ))}
                </div>
                <div className="booking-list">
                  {myBookings
                    .filter((b) => agendaFilter === 'all' || b.status === agendaFilter)
                    .slice(0, visibleCount)
                    .map((b) => {
                      const shop = shops.find((x) => x.id === b.shopId);
                      return (
                        <article className="booking-card" key={b.id}>
                          <div className="booking-date">
                            <strong>{new Date(b.date + 'T12:00:00').getDate()}</strong>
                            <span>
                              {new Intl.DateTimeFormat(ar ? 'ar-TN' : 'fr-FR', {
                                month: 'short',
                              }).format(new Date(b.date + 'T12:00:00'))}
                            </span>
                          </div>
                          <div className="booking-details">
                            <span className={`status-badge ${b.status}`}>
                              <Bidi text={(ar ? statusArabic : statusNames)[b.status]} />
                            </span>
                            <h3>
                              {barber ? b.customer : shop?.name}
                              {barber && b.mine && (
                                <em className="you-badge">{t('vous', 'أنت')}</em>
                              )}
                            </h3>
                            <p>
                              <Bidi text={(ar ? serviceArabic : serviceNames)[b.service]} />
                              <span>
                                {' '}
                                · {b.time} · {b.minutes} min
                              </span>
                            </p>
                          </div>
                          <strong className="booking-price">{b.minutes} min</strong>
                          <div className="booking-actions">
                            {barber ? (
                              <>
                                {b.status === 'pending' && (
                                  <button
                                    className="button primary"
                                    disabled={busy}
                                    onClick={() =>
                                      action(async () => {
                                        await api(`/bookings/${b.id}/accept`, {});
                                        await refresh();
                                        setToast(
                                          s(
                                            'Rendez-vous confirmé. Le client est informé dans sa démo.',
                                            'تم تأكيد الموعد.',
                                          ),
                                        );
                                      })
                                    }
                                  >
                                    <Icon name="check" size={16} />
                                    {t('Accepter', 'قبول')}
                                  </button>
                                )}
                                {b.status === 'accepted' && (
                                  <button
                                    className="button ink"
                                    disabled={busy}
                                    onClick={() => {
                                      setRatedBooking(b);
                                      setRating(0);
                                      open('rate');
                                    }}
                                  >
                                    {t('Terminer & encaisser', 'إنهاء وتأكيد الدفع')}
                                    <Icon name="right" size={16} />
                                  </button>
                                )}
                                {b.mine && ['pending', 'accepted'].includes(b.status) && (
                                  <button
                                    className="text-button muted"
                                    disabled={busy}
                                    onClick={() =>
                                      action(async () => {
                                        if (
                                          !window.confirm(
                                            s('Annuler votre propre séance ?', 'إلغاء موعدك؟'),
                                          )
                                        )
                                          return;
                                        await api(`/bookings/${b.id}/cancel`, {});
                                        await refresh();
                                        setToast(s('Séance annulée.', 'تم إلغاء الموعد.'));
                                      })
                                    }
                                  >
                                    {t('Annuler ma séance', 'إلغاء موعدي')}
                                  </button>
                                )}
                              </>
                            ) : (
                              <>
                                {!['pending', 'accepted'].includes(b.status) && shop && (
                                  <button
                                    className="button outline"
                                    disabled={busy}
                                    onClick={() => startBooking(shop, b.service)}
                                  >
                                    <Icon name="calendar" size={15} />
                                    {t('Réserver à nouveau', 'احجز مجددًا')}
                                  </button>
                                )}
                                {['pending', 'accepted'].includes(b.status) && (
                                  <button
                                    className="text-button muted"
                                    disabled={busy}
                                    onClick={() =>
                                      action(async () => {
                                        if (
                                          !window.confirm(
                                            s('Annuler ce rendez-vous ?', 'هل تريد إلغاء الموعد؟'),
                                          )
                                        )
                                          return;
                                        await api(`/bookings/${b.id}/cancel`, {});
                                        await refresh();
                                        setToast(s('Rendez-vous annulé.', 'تم إلغاء الموعد.'));
                                      })
                                    }
                                  >
                                    {t('Annuler', 'إلغاء')}
                                  </button>
                                )}
                                {b.status === 'completed' &&
                                  (b.rating ? (
                                    <span className="rating">
                                      <Icon name="star" size={16} />
                                      {b.rating}/5
                                    </span>
                                  ) : (
                                    <button
                                      className="button outline"
                                      onClick={() => {
                                        setRatedBooking(b);
                                        setRating(5);
                                        open('rate');
                                      }}
                                    >
                                      <Icon name="star" size={16} />
                                      {t('Donner mon avis', 'قيّم تجربتك')}
                                    </button>
                                  ))}
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                </div>
                {!myBookings.filter((b) => agendaFilter === 'all' || b.status === agendaFilter)
                  .length && (
                  <div className="empty-state compact-empty">
                    <Icon name="calendar" size={30} />
                    <h3>{t('Un peu de place pour un bon moment.', 'عندك متسع للحظة جميلة.')}</h3>
                    <p>
                      {t('Aucun rendez-vous dans cette catégorie.', 'لا توجد مواعيد في هذه الفئة.')}
                    </p>
                    <button className="button primary" onClick={() => navigate('discover')}>
                      {t('Explorer les salons', 'اكتشف الصالونات')}
                    </button>
                  </div>
                )}
                {myBookings.filter((b) => agendaFilter === 'all' || b.status === agendaFilter)
                  .length > visibleCount && (
                  <button
                    className="button outline load-more"
                    onClick={() => setVisibleCount((c) => c + 6)}
                  >
                    {t('Voir la suite', 'عرض المزيد')}
                  </button>
                )}
                {state.pagination.total > state.pagination.limit && (
                  <nav
                    className="booking-pagination"
                    aria-label={s('Pages des rendez-vous', 'صفحات المواعيد')}
                  >
                    <button
                      className="button outline"
                      disabled={busy || state.pagination.page <= 1}
                      onClick={() =>
                        action(async () => {
                          bookingPage.current--;
                          setVisibleCount(6);
                          await refresh();
                        })
                      }
                    >
                      {t('Précédent', 'السابق')}
                    </button>
                    <span>
                      {t(
                        `Page ${state.pagination.page} / ${Math.ceil(state.pagination.total / state.pagination.limit)}`,
                        `صفحة ${state.pagination.page} / ${Math.ceil(state.pagination.total / state.pagination.limit)}`,
                      )}
                    </span>
                    <button
                      className="button outline"
                      disabled={
                        busy ||
                        state.pagination.page * state.pagination.limit >= state.pagination.total
                      }
                      onClick={() =>
                        action(async () => {
                          bookingPage.current++;
                          setVisibleCount(6);
                          await refresh();
                        })
                      }
                    >
                      {t('Suivant', 'التالي')}
                    </button>
                  </nav>
                )}
                {barber && (
                  <div className="demo-lab">
                    <span className="demo-tag">{t('SCÉNARIO DE DÉMO', 'سيناريو تجريبي')}</span>
                    <div>
                      <h3>{t('Testez un premier parrainage.', 'جرّب أول إحالة.')}</h3>
                      <p>
                        {t(
                          'Sami a terminé et payé sa première séance. Sa validation donne 1 tampon à Sami et 1 à Yassine. Une seule fois.',
                          'أكمل سامي جلسته الأولى ودفع. التأكيد يمنح سامي ختمًا وياسين ختمًا، مرة واحدة فقط.',
                        )}
                      </p>
                    </div>
                    <button
                      className="button outline"
                      disabled={busy || state.referralAwarded}
                      onClick={() =>
                        action(async () => {
                          await api('/demo/referral-completed', {});
                          await refresh();
                          setToast(
                            s(
                              'Parrainage confirmé : +1 pour Sami, +1 pour Yassine.',
                              'تم التأكيد: ختم لسامي وختم لياسين.',
                            ),
                          );
                        })
                      }
                    >
                      {state.referralAwarded
                        ? t('Déjà validé', 'تم التأكيد')
                        : t('Valider la séance payée', 'تأكيد الجلسة المدفوعة')}
                      <Icon name="check" size={16} />
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
        {tab === 'loyalty' && (
          <>
            <div className="view-heading">
              <span className="eyebrow">
                {t('ÇA FAIT PLAISIR DE REVENIR', 'العودة لها طعم أحلى')}
              </span>
              <h1>
                {t(
                  barber ? 'Les habitués font les beaux salons.' : 'Chaque visite compte.',
                  barber ? 'الأوفياء يصنعون أجمل الصالونات.' : 'كل زيارة تقرّبك.',
                )}
              </h1>
              <p>
                {t(
                  'Neuf tampons, une coupe offerte. Et plein de bonnes raisons de revenir.',
                  'تسعة أختام، وحلاقة هدية. وأسباب كثيرة للعودة.',
                )}
              </p>
            </div>
            {locked ? (
              lockScreen()
            ) : (
              <div className="loyalty-page-grid">
                <div>
                  {loyaltyCard(true)}
                  <div className="loyalty-shop">
                    <Icon name="pin" size={16} />
                    <span>L’Atelier du Barbier · La Marsa</span>
                    <span className="demo-tag">{t('DÉMO', 'تجريبي')}</span>
                  </div>
                </div>
                <div className="loyalty-explanation">
                  <h2>{t('Votre petit chemin vers le cadeau.', 'خطوات صغيرة نحو هديتك.')}</h2>
                  <div className="explanation-step">
                    <span>01</span>
                    <div>
                      <h3>{t('Un rendez-vous. Un bon moment.', 'موعد. ولحظة جميلة.')}</h3>
                      <p>
                        {t(
                          'Réservez, profitez, réglez au salon. Votre barbier confirme la séance et votre tampon arrive.',
                          'احجز، استمتع وادفع في الصالون. حلّاقك يؤكد الجلسة ويصلك الختم.',
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="explanation-step">
                    <span>02</span>
                    <div>
                      <h3>{t('À deux, c’est encore mieux.', 'مع صاحبك، أحلى.')}</h3>
                      <p>
                        {t(
                          'Invitez un nouvel ami. Après sa première séance payée et confirmée, chacun gagne un tampon.',
                          'ادعُ صديقًا جديدًا. بعد أول جلسة مدفوعة ومؤكدة، يحصل كل منكما على ختم.',
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="explanation-step">
                    <span>03</span>
                    <div>
                      <h3>{t('Neuf tampons. À vous le cadeau.', 'تسعة أختام. هديتك جاهزة.')}</h3>
                      <p>
                        {t(
                          'Présentez votre QR à usage unique au barbier. Il le valide et votre 10e coupe est offerte.',
                          'قدّم رمز الهدية للحلّاق. يؤكده، وتكون حلاقتك العاشرة مجانية.',
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    className="button primary"
                    onClick={() => open(state ? 'invite' : 'login')}
                  >
                    <Icon name="users" size={18} />
                    {t('Inviter mon premier ami', 'ادعُ صديقك الأول')}
                  </button>
                  <div className="loyalty-fine-print">
                    <Icon name="shield" size={17} />
                    <p>
                      {t(
                        'La carte est propre à ce salon. Une coupe offerte ne donne pas de tampon. Le QR expire après 2 minutes et ne peut être utilisé qu’une fois. La démo n’a aucune valeur commerciale.',
                        'البطاقة خاصة بهذا الصالون. الحلاقة المجانية لا تمنح ختمًا. ينتهي الرمز بعد دقيقتين ويستخدم مرة واحدة. العرض التجريبي ليس له قيمة تجارية.',
                      )}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        {tab === 'admin' && (
          <>
            {!state?.admin ? (
              guestGate('Cette page est réservée à l’administration.', 'هذه الصفحة مخصّصة للإدارة.')
            ) : (
              <>
                <div className="view-heading">
                  <span className="eyebrow">{t('CONTRÔLE DU SERVICE', 'إدارة الخدمة')}</span>
                  <h1>{t('Paiements et abonnements.', 'المدفوعات والاشتراكات.')}</h1>
                </div>
                <div className="admin-stats">
                  <div className="admin-stat">
                    <span>{t('En attente', 'قيد الانتظار')}</span>
                    <strong>{adminData?.stats.pending ?? '—'}</strong>
                  </div>
                  <div className="admin-stat">
                    <span>{t('Validés', 'مؤكدة')}</span>
                    <strong>{adminData?.stats.approved ?? '—'}</strong>
                  </div>
                  <div className="admin-stat">
                    <span>{t('Encaissé', 'المحصّل')}</span>
                    <strong>{adminData ? `${adminData.stats.collected} DT` : '—'}</strong>
                  </div>
                </div>
                <div className="filter-row">
                  {(
                    [
                      ['pending', s('En attente', 'قيد الانتظار')],
                      ['approved', s('Validés', 'مؤكدة')],
                      ['rejected', s('Refusés', 'مرفوضة')],
                      ['all', s('Tout', 'الكل')],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      className={`chip ${adminFilter === value ? 'active' : ''}`}
                      onClick={() => setAdminFilter(value)}
                    >
                      <Bidi text={label} />
                    </button>
                  ))}
                </div>

                {!adminData ? (
                  <p className="small-note">{t('Chargement…', 'جار التحميل…')}</p>
                ) : adminData.requests.length === 0 ? (
                  <section className="preferences-card">
                    <p className="small-note">
                      {t('Aucune demande dans ce filtre.', 'لا توجد طلبات في هذا التصنيف.')}
                    </p>
                  </section>
                ) : (
                  <div className="admin-requests">
                    {adminData.requests.map((item) => (
                      <article className={`admin-request ${item.status}`} key={item.id}>
                        <header>
                          <div>
                            <strong>{item.shopName}</strong>
                            <small>
                              <Bidi text={item.ownerName} /> · <Bidi text={item.ownerEmail ?? ''} />
                            </small>
                          </div>
                          <span className={`status-pill ${item.status}`}>
                            {item.status === 'pending'
                              ? t('En attente', 'قيد الانتظار')
                              : item.status === 'approved'
                                ? t('Validé', 'مؤكد')
                                : t('Refusé', 'مرفوض')}
                          </span>
                        </header>
                        <div className="admin-request-meta">
                          <span>
                            {item.amount} DT ·{' '}
                            {item.method === 'd17' ? 'D17' : t('Espèces', 'نقدًا')}
                          </span>
                          <span>
                            {new Intl.DateTimeFormat('fr-FR', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            }).format(new Date(item.createdAt))}
                          </span>
                        </div>
                        {item.note ? <p className="small-note">{item.note}</p> : null}
                        {item.receiptId ? (
                          <a
                            className="admin-receipt"
                            href={`/api/receipts/${item.receiptId}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <img
                              src={`/api/receipts/${item.receiptId}`}
                              alt={s('Reçu de paiement', 'إيصال الدفع')}
                            />
                            <span>{t('Ouvrir le reçu', 'فتح الإيصال')}</span>
                          </a>
                        ) : null}
                        {item.status === 'pending' ? (
                          <div className="admin-actions">
                            <input
                              value={adminNote}
                              placeholder={s(
                                'Motif / note (optionnel)',
                                'السبب / ملاحظة (اختياري)',
                              )}
                              aria-label={s('Note de décision', 'ملاحظة القرار')}
                              onChange={(e) => setAdminNote(e.target.value)}
                            />
                            <button
                              className="button primary"
                              disabled={busy}
                              onClick={() => decidePayment(item.id, 'approve')}
                            >
                              <Icon name="check" size={16} />
                              {t('Accepter', 'قبول')}
                            </button>
                            <button
                              className="button ink"
                              disabled={busy}
                              onClick={() => decidePayment(item.id, 'reject')}
                            >
                              <Icon name="close" size={16} />
                              {t('Refuser', 'رفض')}
                            </button>
                          </div>
                        ) : item.adminNote ? (
                          <p className="small-note">
                            {t('Note', 'ملاحظة')} : <Bidi text={item.adminNote} />
                          </p>
                        ) : null}
                      </article>
                    ))}
                  </div>
                )}

                <section className="preferences-card">
                  <h2>{t('Coordonnées de paiement', 'معلومات الدفع')}</h2>
                  <p className="small-note">
                    {t(
                      'Ce que les salons voient pour payer par D17 ou par virement.',
                      'ما يراه الصالون للدفع عبر D17 أو التحويل.',
                    )}
                  </p>
                  <div className="settings-grid">
                    <input
                      value={settingsForm.d17Number}
                      placeholder={s('Numéro D17', 'رقم D17')}
                      aria-label={s('Numéro D17', 'رقم D17')}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, d17Number: e.target.value })
                      }
                    />
                    <input
                      value={settingsForm.rib}
                      placeholder={s('RIB (20 chiffres)', 'RIB (20 رقمًا)')}
                      aria-label={s('RIB', 'RIB')}
                      onChange={(e) => setSettingsForm({ ...settingsForm, rib: e.target.value })}
                    />
                    <input
                      value={settingsForm.accountName}
                      placeholder={s('Nom du bénéficiaire', 'اسم المستفيد')}
                      aria-label={s('Nom du bénéficiaire', 'اسم المستفيد')}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, accountName: e.target.value })
                      }
                    />
                    <input
                      value={settingsForm.note}
                      placeholder={s('Consigne affichée aux salons', 'تعليمة تظهر للصالونات')}
                      aria-label={s('Consigne', 'تعليمة')}
                      onChange={(e) => setSettingsForm({ ...settingsForm, note: e.target.value })}
                    />
                  </div>
                  <button
                    className="button primary full"
                    disabled={busy}
                    onClick={savePaymentSettings}
                  >
                    {t('Enregistrer', 'حفظ')}
                  </button>
                  <p className="small-note">
                    {t(
                      `Reçus conservés 3 mois puis supprimés · stockage ${adminData?.receiptStorage === 'blob' ? 'Vercel Blob' : 'base de données'}`,
                      `تُحفظ الإيصالات 3 أشهر ثم تُحذف · التخزين ${adminData?.receiptStorage === 'blob' ? 'Vercel Blob' : 'قاعدة البيانات'}`,
                    )}
                  </p>
                </section>
              </>
            )}
          </>
        )}
        {tab === 'profile' && (
          <>
            <div className="view-heading">
              <span className="eyebrow">{t('FAITES COMME CHEZ VOUS', 'اعتبرها مساحتك')}</span>
              <h1>
                {t(
                  barber ? 'Votre salon, votre signature.' : 'Tout simplement vous.',
                  barber ? 'صالونك، بصمتك.' : 'أنت، بكل بساطة.',
                )}
              </h1>
            </div>
            {!state ? (
              guestGate('Votre prochain bon moment commence ici.', 'لحظتك الجميلة تبدأ هنا.')
            ) : (
              <div className="profile-grid">
                <section className="profile-card">
                  <div className="profile-avatar">{barber ? 'K' : 'Y'}</div>
                  <span className="demo-tag">
                    {state.demo
                      ? t('COMPTE DE DÉMONSTRATION', 'حساب تجريبي')
                      : t('COMPTE CONNECTÉ', 'حساب متصل')}
                  </span>
                  <h2>{state.name}</h2>
                  <p>
                    {barber
                      ? s(
                          state.shop
                            ? `${state.shop.name} · ${state.shop.area}`
                            : 'Pas encore de salon',
                          state.shop ? `${state.shop.name} · ${state.shop.area}` : 'لا صالون بعد',
                        )
                      : t('Membre du club des bien coiffés', 'عضو نادي الأناقة')}
                  </p>
                  <div className="profile-stat">
                    <span>
                      {t(
                        barber ? 'Abonnement' : 'Rendez-vous à venir',
                        barber ? 'الاشتراك' : 'المواعيد القادمة',
                      )}
                    </span>
                    <strong>
                      {barber
                        ? t(
                            state.paid ? 'Actif · Démo' : 'Verrouillé',
                            state.paid ? 'نشط · تجريبي' : 'مقفل',
                          )
                        : upcoming.length}
                    </strong>
                  </div>
                  <div className="profile-stat">
                    <span>{t('Mes favoris', 'المفضلة')}</span>
                    <strong>{favorites.length}</strong>
                  </div>
                  <button
                    className="button outline full"
                    onClick={() => {
                      setSelected(null);
                      open('login');
                    }}
                  >
                    {t('Essayer un autre rôle', 'جرّب دورًا آخر')}
                    <Icon name="right" size={16} />
                  </button>
                  <button
                    className="text-button muted"
                    onClick={() =>
                      action(async () => {
                        await api('/auth/logout', {});
                        setState(null);
                        setTab('discover');
                        setToast(s('Vous êtes déconnecté.', 'تم تسجيل الخروج.'));
                      })
                    }
                  >
                    <Icon name="logout" size={16} />
                    {t('Se déconnecter', 'تسجيل الخروج')}
                  </button>
                </section>
                <section className="preferences-card shop-card">
                  <h2>{t('Mon salon.', 'صالوني.')}</h2>
                  {state.shop ? (
                    <>
                      <div className="preference-row">
                        <div>
                          <Icon name="pin" />
                          <span>
                            <strong>{state.shop.name}</strong>
                            <small>
                              {state.shop.area} · {state.shop.address}
                            </small>
                          </span>
                        </div>
                      </div>
                      <p className="small-note">
                        {t(
                          'Votre salon est en ligne. Les réservations arrivent dans votre agenda.',
                          'صالونك متاح الآن، والحجوزات تصل إلى أجندتك.',
                        )}
                      </p>
                      <a className="button outline full" href={`/salons/${state.shop.slug}`}>
                        {t('Voir la page du salon', 'زر صفحة الصالون')}
                        <Icon name="right" size={16} />
                      </a>
                      {state.shop.team && state.shop.team.length > 0 && (
                        <div className="team-list">
                          <h3>{t('L’équipe', 'الفريق')}</h3>
                          {state.shop.team.map((member) => (
                            <div className="team-row" key={`${member.name}-${member.email}`}>
                              <span className="team-avatar">
                                {member.name.slice(0, 1).toUpperCase()}
                              </span>
                              <span>
                                <strong>{member.name}</strong>
                                <small>{member.email || '—'}</small>
                              </span>
                              <em>
                                {member.role === 'owner'
                                  ? t('Propriétaire', 'المالك')
                                  : t('Barbier', 'حلّاق')}
                              </em>
                            </div>
                          ))}
                        </div>
                      )}
                      {state.shop.role !== 'staff' && (
                        <div className="team-invite">
                          <h3>{t('Ajouter un barbier', 'أضف حلّاقًا')}</h3>
                          <p className="small-note">
                            {t(
                              'Deux barbiers, un seul agenda. Votre collègue garde son propre espace client pour réserver chez vous.',
                              'حلّاقان وأجندة واحدة. زميلك يحتفظ بفضاء عميل خاص به ليحجز عندك.',
                            )}
                          </p>
                          <div className="team-invite-row">
                            <input
                              type="email"
                              value={staffEmail}
                              placeholder={s('collegue@gmail.com', 'زميل@gmail.com')}
                              aria-label={s('Adresse Google du collègue', 'بريد الزميل')}
                              onChange={(e) => setStaffEmail(e.target.value)}
                            />
                            <button
                              className="button ink"
                              disabled={busy || !staffEmail.includes('@')}
                              onClick={() =>
                                action(async () => {
                                  await api('/shops/staff', { email: staffEmail.trim() });
                                  setStaffEmail('');
                                  await refresh();
                                  setToast(
                                    s(
                                      'Collègue ajouté. Il voit l’agenda en passant dans l’espace salon.',
                                      'تمت إضافة الزميل. سيرى الأجندة في فضاء الصالون.',
                                    ),
                                  );
                                })
                              }
                            >
                              {t('Ajouter', 'أضف')}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="small-note">
                        {t(
                          'Coiffeur de métier ? Ouvrez votre salon en trois champs : nom, quartier, adresse. Il rejoint le catalogue et ses réservations arrivent dans votre agenda.',
                          'حلّاق محترف؟ افتح صالونك بثلاثة حقول: الاسم، الحي، العنوان. ينضم إلى الكتالوج وتصل حجوزاته إلى أجندتك.',
                        )}
                      </p>
                      {state.demo ? (
                        <button
                          className="google-button"
                          onClick={() => window.location.assign('/api/auth/google/start')}
                        >
                          <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="#4285F4"
                              d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.8Z"
                            />
                            <path
                              fill="#34A853"
                              d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.1-4 1.1-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24Z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.4 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.4a12 12 0 0 0 0 10.8l4-3.1Z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z"
                            />
                          </svg>
                          {t('Continuer avec Google', 'المتابعة عبر Google')}
                        </button>
                      ) : (
                        <button
                          className="button primary full"
                          disabled={busy}
                          onClick={() => {
                            setError('');
                            open('shop');
                          }}
                        >
                          <Icon name="sparkles" size={16} />
                          {t('Ouvrir mon salon', 'افتح صالوني')}
                        </button>
                      )}
                    </>
                  )}
                </section>
                {state.shop && !state.demo && (
                  <section className="preferences-card billing-card">
                    <h2>{t('Abonnement', 'الاشتراك')}</h2>
                    <div className={`billing-status ${state.subscription?.active ? 'ok' : 'due'}`}>
                      <span className="billing-dot" />
                      <strong>
                        {state.subscription?.active ? t('Actif', 'نشط') : t('À régler', 'مستحق')}
                      </strong>
                      <span>
                        {state.subscription?.until
                          ? new Intl.DateTimeFormat(ar ? 'ar-TN' : 'fr-FR', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            }).format(new Date(state.subscription.until))
                          : t('Aucune échéance', 'بدون تاريخ')}
                      </span>
                    </div>
                    <p className="small-note">
                      {state.subscription?.active
                        ? t(
                            `Il reste ${state.subscription.daysLeft} jour(s). Payer maintenant ajoute la durée à la suite.`,
                            `بقي ${state.subscription.daysLeft} يومًا. الدفع الآن يضيف المدة بعدها.`,
                          )
                        : t(
                            'Votre agenda reprend dès que l’administrateur valide le paiement.',
                            'تستأنف أجندتك بمجرد أن يؤكد المسؤول الدفع.',
                          )}
                    </p>
                    <button className="button primary full" onClick={openPayment} disabled={busy}>
                      <Icon name="card" size={16} />
                      {t('Détails de paiement', 'تفاصيل الدفع')}
                    </button>
                    {state.pendingPayment && (
                      <p className="small-note pending-note">
                        <Icon name="clock" size={14} />
                        {t(
                          'Demande envoyée. L’administrateur vérifie le paiement.',
                          'تم إرسال الطلب. المسؤول يتحقق من الدفع.',
                        )}
                      </p>
                    )}
                  </section>
                )}
                <section className="preferences-card">
                  <h2>{t('À votre façon.', 'على ذوقك.')}</h2>
                  <div className="preference-row">
                    <div>
                      <Icon name="globe" />
                      <span>{t('Langue', 'اللغة')}</span>
                    </div>
                    <button className="chip" onClick={() => setLang(ar ? 'fr' : 'ar')}>
                      {ar ? 'العربية → Français' : 'Français → العربية'}
                    </button>
                  </div>
                  <div className="preference-row">
                    <div>
                      <Icon name={dark ? 'moon' : 'sun'} />
                      <span>{t('Apparence', 'المظهر')}</span>
                    </div>
                    <button className="chip" onClick={() => setDark(!dark)}>
                      {t(dark ? 'Sombre' : 'Clair', dark ? 'داكن' : 'فاتح')}
                      <Icon name="chevron" size={14} />
                    </button>
                  </div>
                  {barber && (
                    <>
                      <h3>{t('Explorez les deux expériences', 'اكتشف التجربتين')}</h3>
                      <p>
                        {t(
                          'Ce contrôle ne modifie qu’un environnement démo isolé. Aucun paiement réel.',
                          'هذا الخيار يغيّر العرض التجريبي المعزول فقط. لا يوجد دفع حقيقي.',
                        )}
                      </p>
                      <div className="preference-row">
                        <div>
                          <Icon name="lock" />
                          <span>{t('Simuler un compte impayé', 'محاكاة حساب غير مدفوع')}</span>
                        </div>
                        <button
                          className={`toggle ${!state.paid ? 'on' : ''}`}
                          role="switch"
                          aria-checked={!state.paid}
                          aria-label={s('Simuler un compte impayé', 'محاكاة حساب غير مدفوع')}
                          disabled={busy}
                          onClick={() =>
                            action(async () => {
                              await api('/demo/subscription', { paid: !state.paid });
                              await refresh();
                              setToast(
                                s(
                                  state.paid
                                    ? 'Compte démo verrouillé. Les actions sont aussi refusées par l’API.'
                                    : 'Compte démo réactivé.',
                                  state.paid
                                    ? 'تم قفل الحساب. الخادم يرفض الإجراءات أيضًا.'
                                    : 'تم تفعيل الحساب التجريبي.',
                                ),
                              );
                            })
                          }
                        >
                          <span />
                        </button>
                      </div>
                    </>
                  )}
                  <div className="privacy-note">
                    <Icon name="shield" size={22} />
                    <div>
                      <h3>{t('Une démo. Pas vos données.', 'عرض تجريبي، وليس بياناتك.')}</h3>
                      <p>
                        {t(
                          'Les personnes, avis et disponibilités sont fictifs. La session expire sous 24 h et peut disparaître au redémarrage. Google, Neon et le temps réel de production ne sont pas encore connectés.',
                          'الأشخاص والتقييمات والمواعيد توضيحية. تنتهي الجلسة خلال 24 ساعة وقد تختفي عند إعادة التشغيل. Google وNeon والبث المباشر غير متصلة بعد.',
                        )}
                      </p>
                    </div>
                  </div>
                </section>
              </div>
            )}
          </>
        )}
        {error && !modal && (
          <div className="inline-error" role="alert">
            {error}
            <button className="text-button" onClick={() => setError('')}>
              {t('Fermer', 'إغلاق')}
            </button>
          </div>
        )}
      </main>
      <footer className="footer">
        <span className="footer-brand">
          barber<span>.</span>
        </span>
        <span>
          {t('Les bonnes coupes font les bonnes journées.', 'القصّات الحلوة تصنع الأيام الحلوة.')}
        </span>
        <span className="footer-meta">
          {t('Pensé pour le quartier. Fait pour vous.', 'للحيّ، ولك.')}
          <span>© {new Date().getFullYear()} barber</span>
        </span>
      </footer>
      <nav className="bottom-nav" aria-label={s('Navigation mobile', 'التنقل على الجوال')}>
        {navItems.map((n) => (
          <button
            key={n.id}
            className={tab === n.id ? 'active' : ''}
            onClick={() => navigate(n.id)}
            aria-current={tab === n.id ? 'page' : undefined}
          >
            <span>
              <Icon name={n.icon} size={21} />
              {locked && n.id !== 'discover' && (
                <i className="nav-lock">
                  <Icon name="lock" size={9} />
                </i>
              )}
            </span>
            <small>{t(n.label, n.arabic)}</small>
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast" role="status">
          <span className="toast-check">
            <Icon name="check" size={17} />
          </span>
          <Bidi text={toast} />
          <button aria-label="Fermer / إغلاق" onClick={() => setToast('')}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      {modal && (
        <Dialog
          title={
            modal === 'login'
              ? t('Un bon moment commence ici.', 'لحظة جميلة تبدأ هنا.')
              : modal === 'booking'
                ? t('Votre fauteuil vous attend.', 'كرسيك ينتظرك.')
                : modal === 'rate'
                  ? barber
                    ? t('Tout s’est bien passé ?', 'هل سارت الأمور جيدًا؟')
                    : t('Alors, cette nouvelle tête ?', 'كيف كانت تجربتك؟')
                  : modal === 'invite'
                    ? t('Les amis, c’est fait pour ça.', 'الأصحاب لهذا وُجدوا.')
                    : modal === 'reward'
                      ? t('C’est cadeau. Vous l’avez mérité.', 'هدية تستحقها.')
                      : modal === 'scan'
                        ? t('Valider une coupe offerte.', 'تأكيد حلاقة مجانية.')
                        : modal === 'subscription'
                          ? t('Votre prochain chapitre.', 'فصلك القادم.')
                          : modal === 'payment'
                            ? t('Détails du paiement.', 'تفاصيل الدفع.')
                            : modal === 'shop'
                              ? t('Ouvrez votre salon.', 'افتح صالونك.')
                              : t('Les nouvelles du salon.', 'أخبار الصالون.')
          }
          onClose={() => {
            if (!busy) {
              setModal(null);
              setError('');
            }
          }}
        >
          {modal === 'login' && (
            <>
              <div className="login-illustration">
                <img src="/brand/mark.svg" alt="" width="64" height="64" />
                <span>barber.</span>
              </div>
              <p className="dialog-description">
                {t(
                  'Vos rendez-vous et vos petites récompenses. Sans mot de passe à retenir.',
                  'مواعيدك ومكافآتك الصغيرة. بدون كلمة مرور تتذكرها.',
                )}
              </p>
              <button
                className="google-button"
                disabled={loadingGoogle || busy}
                onClick={() => {
                  setLoadingGoogle(true);
                  setError('');
                  window.location.assign('/api/auth/google/start');
                }}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.61 4.61 0 0 1-2 3.02v2.51h3.24c1.89-1.74 2.98-4.31 2.98-7.36Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.05.97-3.38.97-2.61 0-4.82-1.76-5.61-4.12H3.05v2.59A10 10 0 0 0 12 22Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M6.39 13.93a6 6 0 0 1 0-3.86V7.48H3.05a10 10 0 0 0 0 9.04l3.34-2.59Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.95c1.47 0 2.78.51 3.82 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.95 5.48l3.34 2.59A5.99 5.99 0 0 1 12 5.95Z"
                  />
                </svg>
                {t(
                  loadingGoogle ? 'Connexion…' : 'Continuer avec Google',
                  loadingGoogle ? 'جارٍ الاتصال…' : 'المتابعة باستخدام Google',
                )}
              </button>
              <p className="oauth-note">
                {t(
                  'Connexion sécurisée par Google. Aucun mot de passe à retenir.',
                  'تسجيل دخول آمن عبر Google. بدون كلمة مرور.',
                )}
              </p>
              <p className="one-account-note">
                {t(
                  'Un seul compte pour les deux côtés : client aujourd’hui, salon demain. Vous changez d’espace à tout moment, sans rien recréer.',
                  'حساب واحد للجانبين: عميل اليوم وصالون غدًا. تنتقل بين الفضاءين وقتما تشاء.',
                )}
              </p>
              <div className="or-divider">
                <span />
                {t('OU, JUSTE POUR ESSAYER', 'أو، للتجربة فقط')}
                <span />
              </div>
              <div className="demo-links">
                <button disabled={busy} onClick={() => login('customer')}>
                  <Icon name="user" size={15} />
                  {t('Démo client', 'تجربة عميل')}
                </button>
                <button disabled={busy} onClick={() => login('barber')}>
                  <Icon name="scissors" size={15} />
                  {t('Démo salon', 'تجربة صالون')}
                </button>
              </div>
              <p className="small-note centered">
                <Icon name="shield" size={14} />
                {t(
                  'Sans inscription. Sans paiement. Sans engagement.',
                  'بدون تسجيل. بدون دفع. بدون التزام.',
                )}
              </p>
            </>
          )}
          {modal === 'booking' && selected && (
            <>
              <div className="booking-shop-preview">
                <img src={selected.image} alt="" />
                <div>
                  <h3>{selected.name}</h3>
                  <p>
                    <Icon name="pin" size={13} />
                    {selected.area}
                  </p>
                </div>
                <span className="rating">
                  <Icon name="star" size={13} />
                  {selected.rating}
                </span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  action(async () => {
                    await api('/bookings', { shopId: selected.id, service, date, time });
                    await refresh();
                    setModal(null);
                    setSelected(null);
                    setTab('bookings');
                    setToast(
                      s(
                        'C’est réservé ! Votre barbier va confirmer votre rendez-vous.',
                        'تم الحجز! حلّاقك سيؤكد الموعد.',
                      ),
                    );
                  });
                }}
              >
                <fieldset>
                  <legend>{t('Votre petit rituel', 'طقسك المفضل')}</legend>
                  <div className="service-options">
                    {['cut', 'beard', 'combo'].map((id) => (
                      <label key={id} className={service === id ? 'selected' : ''}>
                        <input
                          type="radio"
                          name="service"
                          value={id}
                          checked={service === id}
                          onChange={() => setService(id)}
                        />
                        <span>
                          <Bidi text={(ar ? serviceArabic : serviceNames)[id]} />
                          <small>{id === 'cut' ? '30' : id === 'beard' ? '20' : '50'} min</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="form-label">
                  {t('Quel jour ?', 'أي يوم؟')}
                  <input
                    type="date"
                    value={date}
                    min={new Date().toISOString().slice(0, 10)}
                    max={new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)}
                    required
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                <fieldset>
                  <legend>{t('À quelle heure ?', 'أي ساعة؟')}</legend>
                  <div className="time-slots">
                    {['09:00', '10:00', '11:30', '14:00', '14:30', '15:00', '16:30', '17:30'].map(
                      (slot) => (
                        <label key={slot} className={time === slot ? 'selected' : ''}>
                          <input
                            type="radio"
                            name="time"
                            value={slot}
                            checked={time === slot}
                            onChange={() => setTime(slot)}
                          />
                          {slot}
                        </label>
                      ),
                    )}
                  </div>
                </fieldset>
                <div className="booking-summary">
                  <span>{t('Durée du rendez-vous', 'مدة الموعد')}</span>
                  <strong>
                    {service === 'beard' ? '20' : service === 'combo' ? '50' : '30'} min
                  </strong>
                </div>
                <button type="submit" className="button primary full" disabled={busy}>
                  {busy
                    ? t('On vous garde la place…', 'نحجز مكانك…')
                    : t('Confirmer mon rendez-vous', 'تأكيد موعدي')}
                  <Icon name="right" size={17} />
                </button>
                <p className="small-note centered">
                  <Icon name="shield" size={14} />
                  {t('Démo gratuite · aucun prélèvement', 'تجربة مجانية · بدون خصم')}
                </p>
              </form>
            </>
          )}
          {modal === 'rate' &&
            ratedBooking &&
            (barber ? (
              <>
                <div className="confirm-illustration">
                  <Icon name="scissors" size={40} />
                </div>
                <p className="dialog-description">
                  {t(
                    `Confirmez que ${ratedBooking.customer} a terminé sa séance et réglé au salon.`,
                    `أكد أن ${ratedBooking.customer} أكمل جلسته ودفع في الصالون.`,
                  )}
                </p>
                <div className="notice">
                  <Icon name="shield" size={20} />
                  {t(
                    'Cette confirmation attribue un seul tampon. Elle ne doit être faite qu’après paiement.',
                    'هذا التأكيد يمنح ختمًا واحدًا فقط، ولا يتم إلا بعد الدفع.',
                  )}
                </div>
                <button
                  className="button primary full"
                  disabled={busy}
                  onClick={() =>
                    action(async () => {
                      await api(`/bookings/${ratedBooking.id}/complete`, {});
                      await refresh();
                      setModal(null);
                      setToast(
                        s(
                          'Séance terminée et paiement confirmé. Le tampon est attribué.',
                          'اكتملت الجلسة وتأكد الدفع. تم منح الختم.',
                        ),
                      );
                    })
                  }
                >
                  {t('Oui, séance payée et terminée', 'نعم، الجلسة مكتملة ومدفوعة')}
                  <Icon name="check" size={18} />
                </button>
              </>
            ) : (
              <>
                <p className="dialog-description">
                  {t(
                    'Un petit geste pour vous. Un grand sourire pour votre barbier.',
                    'لفتة صغيرة منك، وابتسامة كبيرة لحلّاقك.',
                  )}
                </p>
                <div className="star-picker" role="group" aria-label={s('Votre note', 'تقييمك')}>
                  {[1, 2, 3, 4, 5].map((v) => (
                    <button
                      key={v}
                      aria-label={`${v} / 5`}
                      disabled={busy}
                      className={rating >= v ? 'filled' : ''}
                      onClick={() => {
                        setRating(v);
                        action(async () => {
                          await api(`/bookings/${ratedBooking.id}/rate`, { rating: v });
                          await refresh();
                          setModal(null);
                          setToast(
                            s(
                              'Merci ! Votre avis a été enregistré dans la démo.',
                              'شكرًا! تم حفظ تقييمك في العرض التجريبي.',
                            ),
                          );
                        });
                      }}
                    >
                      <Icon name="star" size={37} />
                    </button>
                  ))}
                </div>
                <p className="rating-label">
                  {t(
                    [
                      '',
                      'Pas cette fois',
                      'Peut mieux faire',
                      'Un bon moment',
                      'Très belle coupe',
                      'Au poil. Vraiment.',
                    ][rating],
                    [
                      '',
                      'ليس هذه المرة',
                      'يمكن التحسين',
                      'تجربة جيدة',
                      'قصّة جميلة',
                      'ممتاز، بكل معنى الكلمة.',
                    ][rating],
                  )}
                </p>
                <p className="small-note centered">
                  {t(
                    'Touchez une étoile pour envoyer votre avis. Deux gestes, c’est tout.',
                    'اضغط على نجمة لإرسال تقييمك. خطوتان فقط.',
                  )}
                </p>
              </>
            ))}
          {modal === 'invite' && (
            <>
              <div className="invite-illustration">
                <Icon name="users" size={54} />
                <span>+1</span>
              </div>
              <p className="dialog-description">
                {t(
                  'Offrez-lui une bonne adresse. Gagnez un tampon après sa première séance payée et confirmée.',
                  'شاركه عنوانًا مميزًا. تحصل على ختم بعد أول جلسة مدفوعة ومؤكدة له.',
                )}
              </p>
              <div className="invite-reward">
                <span>
                  <Icon name="user" /> {t('Votre ami', 'صديقك')}
                  <strong>+1 {t('tampon', 'ختم')}</strong>
                </span>
                <span className="invite-plus">&</span>
                <span>
                  <Icon name="gift" /> {t('Vous', 'أنت')}
                  <strong>+1 {t('tampon', 'ختم')}</strong>
                </span>
              </div>
              <label className="form-label">
                {t('Votre lien de démo personnel', 'رابطك التجريبي الشخصي')}
                <input
                  readOnly
                  value={
                    typeof window === 'undefined'
                      ? ''
                      : `${window.location.origin}/?invite=${state?.inviteCode || ''}`
                  }
                />
              </label>
              <button
                className="button primary full"
                onClick={() =>
                  action(async () => {
                    const link = `${window.location.origin}/?invite=${state?.inviteCode}`;
                    try {
                      await navigator.clipboard.writeText(link);
                      setToast(s('Lien copié. À vous de jouer !', 'تم نسخ الرابط. دورك الآن!'));
                    } catch {
                      throw new Error(
                        s(
                          'Copiez le lien depuis le champ ci-dessus.',
                          'انسخ الرابط من الحقل أعلاه.',
                        ),
                      );
                    }
                  })
                }
              >
                <Icon name="copy" size={17} />
                {t('Copier mon invitation', 'انسخ دعوتي')}
              </button>
              <p className="small-note">
                {t(
                  'Scénario de pré-release : le lien est partageable, mais l’attribution entre deux vrais comptes attend Google et Neon. Testez la validation dans le rôle barbier.',
                  'سيناريو تجريبي: الرابط قابل للمشاركة، لكن الربط بين حسابين حقيقيين ينتظر Google وNeon. جرّب التأكيد بدور الحلّاق.',
                )}
              </p>
            </>
          )}
          {modal === 'reward' && (
            <>
              <p className="dialog-description">
                {t(
                  'Montrez ce QR au barbier. Deux minutes, un scan, un bon moment offert.',
                  'اعرض الرمز على حلّاقك. دقيقتان، مسح واحد، ولحظة جميلة هدية.',
                )}
              </p>
              <div className={`reward-qr ${qrRemaining === 0 ? 'expired' : ''}`}>
                {qr && (
                  <img src={qr} alt={s('QR cadeau à usage unique', 'رمز هدية يستخدم مرة واحدة')} />
                )}
              </div>
              <p className="qr-timer">
                {qrRemaining > 0
                  ? t(`Valable encore ${qrRemaining} s`, `صالح لمدة ${qrRemaining} ثانية`)
                  : t(
                      'QR expiré. Fermez et générez-en un nouveau.',
                      'انتهت الصلاحية. أغلق وأنشئ رمزًا جديدًا.',
                    )}
              </p>
              <p className="small-note">
                {t(
                  'Pour tester : copiez le code, passez en démo barbier, puis « Scanner ». Aucun cadeau réel ne peut être utilisé.',
                  'للتجربة: انسخ الرمز، انتقل إلى دور الحلّاق ثم «مسح». لا يمكن استهلاك هدية حقيقية.',
                )}
              </p>
              <button
                className="button outline full"
                disabled={!qrRemaining}
                onClick={() =>
                  action(async () => {
                    await navigator.clipboard.writeText(scanToken);
                    setToast(s('Code de test copié.', 'تم نسخ رمز التجربة.'));
                  })
                }
              >
                <Icon name="copy" size={16} />
                {t('Copier le code de test', 'انسخ رمز التجربة')}
              </button>
            </>
          )}
          {modal === 'scan' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                action(async () => {
                  await api('/rewards/redeem', { token: scanToken });
                  await refresh();
                  setModal(null);
                  setToast(
                    s(
                      'C’est validé ! Une coupe offerte, un client heureux.',
                      'تم التأكيد! حلاقة مجانية وعميل سعيد.',
                    ),
                  );
                });
              }}
            >
              <QrScanner arabic={ar} onRead={setScanToken} />
              <p className="dialog-description">
                {t(
                  'Collez le code généré depuis la carte client. Le serveur vérifie le solde, le rôle et l’expiration avant toute utilisation.',
                  'ألصق الرمز من بطاقة العميل. يتحقق الخادم من الرصيد والدور والصلاحية قبل الاستخدام.',
                )}
              </p>
              <label className="form-label">
                {t('Code à usage unique', 'رمز لمرة واحدة')}
                <input
                  required
                  value={scanToken}
                  maxLength={100}
                  onChange={(e) => setScanToken(e.target.value)}
                  placeholder={s('Collez le code ici', 'ألصق الرمز هنا')}
                />
              </label>
              <button className="button primary full" disabled={busy || !scanToken}>
                {t('Valider la coupe offerte', 'تأكيد الحلاقة المجانية')}
                <Icon name="check" size={18} />
              </button>
              <p className="small-note">
                {t(
                  'La caméra lit le QR ; seul le serveur peut autoriser sa validation. Vous pouvez aussi coller le code pour tester sur un seul appareil.',
                  'الكاميرا تقرأ الرمز، لكن الخادم وحده يأذن بالتأكيد. يمكنك أيضًا لصق الرمز للتجربة على جهاز واحد.',
                )}
              </p>
            </form>
          )}
          {modal === 'payment' && (
            <>
              {!payments ? (
                <p className="dialog-description">
                  {t('Chargement du paiement…', 'جار تحميل الدفع…')}
                </p>
              ) : (
                <>
                  <div className={`billing-status ${payments.subscription.active ? 'ok' : 'due'}`}>
                    <span className="billing-dot" />
                    <strong>
                      {payments.subscription.active
                        ? t('Abonnement actif', 'اشتراك نشط')
                        : t('À régler', 'مستحق')}
                    </strong>
                    <span>
                      {payments.subscription.until
                        ? `${payments.subscription.daysLeft} j`
                        : t('Aucune échéance', 'بدون تاريخ')}
                    </span>
                  </div>

                  <div className="plan-grid">
                    {payments.plans.map((item) => (
                      <button
                        key={item.id}
                        className={`plan-card ${plan === item.id ? 'selected' : ''}`}
                        onClick={() => setPlan(item.id)}
                        aria-pressed={plan === item.id}
                      >
                        <strong>{item.label}</strong>
                        <span className="plan-price">{tnd(item.millimes)}</span>
                        <small>{t(`${item.days} jours`, `${item.days} يومًا`)}</small>
                      </button>
                    ))}
                  </div>

                  <div className="method-toggle">
                    <button
                      className={payMethod === 'd17' ? 'active' : ''}
                      onClick={() => setPayMethod('d17')}
                    >
                      <Icon name="card" size={16} />
                      D17
                    </button>
                    <button
                      className={payMethod === 'cash' ? 'active' : ''}
                      onClick={() => setPayMethod('cash')}
                    >
                      <Icon name="receipt" size={16} />
                      {t('Espèces', 'نقدًا')}
                    </button>
                  </div>

                  {payMethod === 'd17' ? (
                    <div className="pay-details">
                      {payments.details.d17Number ? (
                        <div className="pay-detail-row">
                          <span>D17</span>
                          <strong>{payments.details.d17Number}</strong>
                          <button
                            className="chip"
                            onClick={() => copyText(payments.details.d17Number)}
                          >
                            {t('Copier', 'نسخ')}
                          </button>
                        </div>
                      ) : null}
                      {payments.details.rib ? (
                        <div className="pay-detail-row">
                          <span>RIB</span>
                          <strong>{payments.details.rib}</strong>
                          <button className="chip" onClick={() => copyText(payments.details.rib)}>
                            {t('Copier', 'نسخ')}
                          </button>
                        </div>
                      ) : null}
                      {payments.details.accountName ? (
                        <div className="pay-detail-row">
                          <span>{t('Bénéficiaire', 'المستفيد')}</span>
                          <strong>{payments.details.accountName}</strong>
                        </div>
                      ) : null}
                      {payments.details.note ? (
                        <p className="small-note">{payments.details.note}</p>
                      ) : null}
                      {!payments.details.d17Number && !payments.details.rib ? (
                        <p className="small-note">
                          {t(
                            'Les coordonnées D17 arrivent ici dès que l’administrateur les enregistre.',
                            'ستظهر معلومات D17 هنا بمجرد أن يسجّلها المسؤول.',
                          )}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="pay-details">
                      <p className="small-note">
                        {t(
                          'Remettez les espèces au salon, puis envoyez la demande. L’administrateur valide et votre abonnement démarre.',
                          'سلّم المبلغ نقدًا في الصالون ثم أرسل الطلب. يؤكد المسؤول ويبدأ اشتراكك.',
                        )}
                      </p>
                    </div>
                  )}

                  <label className={`upload-zone ${receipt ? 'has-file' : ''}`}>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void readReceipt(file);
                      }}
                    />
                    {receipt ? (
                      <>
                        <img className="receipt-preview" src={receipt.preview} alt="" />
                        <span className="upload-label">
                          <Icon name="check" size={15} />
                          <Bidi text={receipt.name} />
                        </span>
                      </>
                    ) : (
                      <>
                        <Icon name="upload" size={22} />
                        <span className="upload-label">
                          {payMethod === 'd17'
                            ? t('Joindre la capture D17', 'أرفق صورة D17')
                            : t('Joindre un reçu (optionnel)', 'أرفق إيصالًا (اختياري)')}
                        </span>
                        <small>
                          {t('JPEG, PNG ou WebP · 3 Mo max', 'JPEG أو PNG أو WebP · 3 ميغا')}
                        </small>
                      </>
                    )}
                  </label>

                  <textarea
                    className="pay-note"
                    value={payNote}
                    maxLength={280}
                    placeholder={s('Référence du paiement, précision…', 'مرجع الدفع، توضيح…')}
                    aria-label={s('Note pour l’administrateur', 'ملاحظة للمسؤول')}
                    onChange={(e) => setPayNote(e.target.value)}
                  />

                  <button
                    className="button primary full"
                    disabled={
                      busy ||
                      payments.pending ||
                      (payMethod === 'd17' &&
                        !receipt &&
                        !payments.details.d17Number &&
                        !payments.details.rib)
                    }
                    onClick={submitPayment}
                  >
                    <Icon name="check" size={16} />
                    {t('Envoyer la demande', 'إرسال الطلب')}
                  </button>
                  {payments.pending ? (
                    <p className="notice">
                      {t(
                        'Une demande est déjà en attente. Vous pouvez la remplacer dès que l’administrateur l’a traitée.',
                        'هناك طلب قيد الانتظار. يمكنك إرسال طلب آخر بعد معالجة المسؤول له.',
                      )}
                    </p>
                  ) : null}

                  {payments.requests.length > 0 && (
                    <div className="request-list">
                      <h3>{t('Vos demandes', 'طلباتك')}</h3>
                      {payments.requests.map((item) => (
                        <div className="request-row" key={item.id}>
                          <span className={`status-dot ${item.status}`} />
                          <div>
                            <strong>
                              {item.amount} DT ·{' '}
                              {item.method === 'd17' ? 'D17' : t('Espèces', 'نقدًا')}
                            </strong>
                            <small>
                              {new Intl.DateTimeFormat(ar ? 'ar-TN' : 'fr-FR', {
                                day: '2-digit',
                                month: 'short',
                              }).format(new Date(item.createdAt))}
                              {' · '}
                              {item.status === 'pending'
                                ? t('en attente', 'قيد الانتظار')
                                : item.status === 'approved'
                                  ? t('validé', 'مؤكد')
                                  : t('refusé', 'مرفوض')}
                            </small>
                            {item.adminNote ? <p className="small-note">{item.adminNote}</p> : null}
                          </div>
                          {item.receiptId ? (
                            <a
                              className="receipt-link"
                              href={`/api/receipts/${item.receiptId}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <Icon name="receipt" size={16} />
                            </a>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {modal === 'shop' && (
            <>
              <p className="dialog-description">
                {t(
                  'Trois champs, et votre salon entre dans le catalogue barber. Les clients réservent, vous confirmez.',
                  'ثلاثة حقول فقط، ويظهر صالونك في كتالوج barber: العملاء يحجزون وأنت تؤكد.',
                )}
              </p>
              <label className="form-label">
                {t('Nom du salon', 'اسم الصالون')}
                <input
                  type="text"
                  value={shopName}
                  maxLength={60}
                  required
                  placeholder={s('Salon Amine', 'صالون أمين')}
                  onChange={(e) => setShopName(e.target.value)}
                />
              </label>
              <label className="form-label">
                {t('Quartier', 'الحي')}
                <input
                  type="text"
                  value={shopArea}
                  maxLength={40}
                  required
                  placeholder={s('La Marsa', 'المرسى')}
                  onChange={(e) => setShopArea(e.target.value)}
                />
              </label>
              <label className="form-label">
                {t('Adresse', 'العنوان')}
                <input
                  type="text"
                  value={shopAddress}
                  maxLength={90}
                  required
                  placeholder={s('12 rue du Port', '12 شارع الميناء')}
                  onChange={(e) => setShopAddress(e.target.value)}
                />
              </label>
              <button
                className="button primary full"
                disabled={busy || !shopName.trim() || !shopArea.trim() || !shopAddress.trim()}
                onClick={() =>
                  action(async () => {
                    const created = await api<{ shop: { name: string; area: string } }>('/shops', {
                      name: shopName.trim(),
                      area: shopArea.trim(),
                      address: shopAddress.trim(),
                    });
                    const next = await api<typeof state>('/state');
                    if (next) setState(next);
                    const catalog = await api<{ shops: Shop[] }>('/catalog');
                    if (catalog?.shops) setShops(catalog.shops);
                    setShopName('');
                    setShopArea('');
                    setShopAddress('');
                    setModal(null);
                    setToast(
                      s(
                        `${created.shop.name} est en ligne. Vos réservations arrivent ici.`,
                        `${created.shop.name} متاح الآن. حجوزاتك تصل هنا.`,
                      ),
                    );
                  })
                }
              >
                {busy ? t('Création…', 'جارٍ الإنشاء…') : t('Créer mon salon', 'إنشاء الصالون')}
                <Icon name="right" size={16} />
              </button>
              <p className="small-note">
                {t(
                  'Les prestations sont créées en « prix au salon » : vous fixez vos tarifs avec vos clients.',
                  'الخدمات تُنشأ بـ«السعر في الصالون»: تحدّد أسعارك مع عملائك.',
                )}
              </p>
            </>
          )}
          {modal === 'subscription' && (
            <>
              <div className="confirm-illustration">
                <Icon name="lock" size={40} />
              </div>
              <p className="dialog-description">
                {t(
                  'Votre agenda, vos réservations et la fidélité de vos clients, dans un seul espace.',
                  'مواعيدك وحجوزاتك ووفاء عملائك في مساحة واحدة.',
                )}
              </p>
              <ul className="subscription-features">
                {[
                  s('Réservations simples, agenda lisible', 'حجوزات بسيطة ومواعيد واضحة'),
                  s('Carte fidélité et QR sécurisés', 'بطاقة وفاء ورموز محمية'),
                  s('Votre page salon, prête à être découverte', 'صفحة صالونك جاهزة للاكتشاف'),
                ].map((x) => (
                  <li key={x}>
                    <Icon name="check" size={17} />
                    <Bidi text={x} />
                  </li>
                ))}
              </ul>
              <div className="notice">
                {t(
                  'Aperçu de démonstration : rien n’est facturé. Un vrai salon règle son abonnement par D17 ou en espèces depuis « Détails de paiement ».',
                  'عرض تجريبي: لا يوجد أي تحصيل. الصالون الحقيقي يدفع اشتراكه عبر D17 أو نقدًا من «تفاصيل الدفع».',
                )}
              </div>
              <button
                className="button primary full"
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    await api('/demo/subscription', { paid: true });
                    await refresh();
                    setModal(null);
                    setToast(
                      s(
                        'Démo réactivée. Bienvenue dans votre salon.',
                        'تم تفعيل العرض التجريبي. مرحبًا بك في صالونك.',
                      ),
                    );
                  })
                }
              >
                {t('Réactiver la démo gratuite', 'تفعيل التجربة المجانية')}
                <Icon name="right" size={17} />
              </button>
            </>
          )}
          {error && (
            <div className="inline-error" role="alert">
              <Bidi text={error} />
            </div>
          )}
          {busy && (
            <div className="busy-indicator" role="status">
              {t('Un petit coup de peigne…', 'لمسة مشط أخيرة…')}
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}
