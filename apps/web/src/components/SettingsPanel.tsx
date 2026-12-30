import { useEffect, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Download, Laptop, Save, Smartphone } from 'lucide-react';
import type { BusinessSummary, T1Country, UserRole } from '@crm/shared';
import { api } from '../lib/api';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface SettingsPanelProps {
  business: BusinessSummary;
  userRole: UserRole;
  onBusinessUpdated: (updated: BusinessSummary) => void;
}

const T1_COUNTRIES: { code: T1Country; label: string; currency: string }[] = [
  { code: 'US', label: 'United States', currency: 'USD' },
  { code: 'UK', label: 'United Kingdom', currency: 'GBP' },
  { code: 'CA', label: 'Canada', currency: 'CAD' },
  { code: 'AU', label: 'Australia', currency: 'AUD' },
  { code: 'NZ', label: 'New Zealand', currency: 'NZD' },
];

export function SettingsPanel({ business, userRole, onBusinessUpdated }: SettingsPanelProps) {
  const [name, setName] = useState(business.name);
  const [country, setCountry] = useState<T1Country>(business.country);
  const [timezone, setTimezone] = useState(business.timezone);
  const [currency, setCurrency] = useState(business.currency);
  const [googlePlaceId, setGooglePlaceId] = useState(business.google_place_id ?? '');
  const [bookingUrl, setBookingUrl] = useState(business.booking_url ?? '');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [tipsText, setTipsText] = useState(business.niche_config.aftercare_tips.join('\n'));
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    setName(business.name);
    setCountry(business.country);
    setTimezone(business.timezone);
    setCurrency(business.currency);
    setGooglePlaceId(business.google_place_id ?? '');
    setBookingUrl(business.booking_url ?? '');
    setTipsText(business.niche_config.aftercare_tips.join('\n'));
  }, [business]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.business.updateSettings({
        name,
        country,
        timezone,
        currency,
        google_place_id: googlePlaceId.trim() || null,
        booking_url: bookingUrl.trim() || null,
        ...(telegramChatId.trim() ? { telegram_chat_id: telegramChatId.trim() } : {}),
        aftercare_tips: tipsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setSavedMsg('Shop settings saved & synced.');
      onBusinessUpdated(res.business);
      window.setTimeout(() => setSavedMsg(null), 3000);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save settings');
    },
  });

  async function handlePwaInstall() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
      setInstallPrompt(null);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 p-4 sm:p-6 space-y-5">
      {/* Multi-Platform App Install Card */}
      <section className="rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold">Install Mobile & Desktop App ($0)</h2>
            <p className="mt-1 text-xs text-slate-300">
              One synced codebase runs in browser, installable PWA (iOS/Android/Win/Mac), Android
              APK (Capacitor), and Desktop app (Tauri v2).
            </p>
          </div>
          {installPrompt && !installed ? (
            <button
              type="button"
              onClick={handlePwaInstall}
              className="touch-target inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <Download className="h-4 w-4" /> Install App Now
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-amber-400">
              {installed ? 'Installed!' : 'PWA Ready'}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl bg-slate-800/80 p-3 text-xs text-slate-300">
            <p className="flex items-center gap-1.5 font-bold text-white">
              <Smartphone className="h-4 w-4 text-amber-400" /> Phone / Tablet
            </p>
            <p className="mt-1">
              iPhone/iPad: Share → <strong>Add to Home Screen</strong>. Android: Chrome Menu →{' '}
              <strong>Install App</strong> or share the Capacitor <span className="font-mono">.apk</span>.
            </p>
          </div>
          <div className="rounded-xl bg-slate-800/80 p-3 text-xs text-slate-300">
            <p className="flex items-center gap-1.5 font-bold text-white">
              <Laptop className="h-4 w-4 text-amber-400" /> Windows / Mac
            </p>
            <p className="mt-1">
              Click browser address-bar <strong>Install</strong> icon, or build native{' '}
              <span className="font-mono">.msi / .dmg</span> via GitHub Actions Tauri workflow.
            </p>
          </div>
        </div>
      </section>

      {/* Personalized Shop Settings Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Shop Personalization</h2>
            <p className="text-xs text-slate-500">
              Niche: <span className="font-mono">{business.niche}</span> • Role:{' '}
              <span className="font-semibold capitalize">{userRole}</span>
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}
        {savedMsg && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700">
            {savedMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Shop Name
              </label>
              <input
                required
                disabled={userRole !== 'owner'}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                T1 Country & Currency
              </label>
              <div className="mt-1 flex gap-2">
                <select
                  disabled={userRole !== 'owner'}
                  value={country}
                  onChange={(e) => {
                    const next = e.target.value as T1Country;
                    setCountry(next);
                    const match = T1_COUNTRIES.find((c) => c.code === next);
                    if (match) setCurrency(match.currency);
                  }}
                  className="touch-target flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100"
                >
                  {T1_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  disabled={userRole !== 'owner'}
                  value={currency}
                  maxLength={3}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="touch-target w-20 rounded-xl border border-slate-300 px-3 text-center font-mono text-sm uppercase disabled:bg-slate-100"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                IANA Timezone (Quiet Hours)
              </label>
              <input
                required
                disabled={userRole !== 'owner'}
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="America/Chicago"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 font-mono text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Google Business Place ID
              </label>
              <input
                disabled={userRole !== 'owner'}
                value={googlePlaceId}
                onChange={(e) => setGooglePlaceId(e.target.value)}
                placeholder="ChIJ..."
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 font-mono text-sm disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Booking Calendar URL (Cal.com / Google)
              </label>
              <input
                disabled={userRole !== 'owner'}
                value={bookingUrl}
                onChange={(e) => setBookingUrl(e.target.value)}
                placeholder="https://cal.com/your-shop"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Telegram Owner Alert Chat ID (Optional)
              </label>
              <input
                disabled={userRole !== 'owner'}
                value={telegramChatId}
                onChange={(e) => setTelegramChatId(e.target.value)}
                placeholder="Leave blank to keep existing"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 font-mono text-sm disabled:bg-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Post-Service Aftercare Tips (1 per line)
            </label>
            <textarea
              rows={3}
              disabled={userRole !== 'owner'}
              value={tipsText}
              onChange={(e) => setTipsText(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm disabled:bg-slate-100"
            />
          </div>

          {userRole === 'owner' && (
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="touch-target inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {saveMutation.isPending ? 'Saving...' : 'Save Shop Settings'}
            </button>
          )}
        </form>
      </section>

      {/* Bay Stages Reference */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Configured Live Car Tracker Stages ({business.niche_config.bay_stages.length})
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {business.niche_config.bay_stages.map((stage, idx) => (
            <div
              key={stage.key}
              className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                  {idx + 1}
                </span>
                <span className="text-sm font-medium text-slate-900">{stage.label}</span>
              </div>
              {stage.notify_email && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  <CheckCircle2 className="h-3 w-3" /> Email
                </span>
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
