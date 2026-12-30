import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Calendar, Car, CheckCircle2, Sparkles } from 'lucide-react';
import { api, formatMoney } from '../lib/api';

interface QuotePageProps {
  slug: string;
  onBackToShop?: () => void;
}

const VEHICLE_SIZES = ['Sedan / Coupe', 'SUV / Crossover', 'Truck / Van'];

export function QuotePage({ slug, onBackToShop }: QuotePageProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [serviceName, setServiceName] = useState('');
  const [vehicleLabel, setVehicleLabel] = useState('');
  const [vehicleSize, setVehicleSize] = useState(VEHICLE_SIZES[0]);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [preferredDate, setPreferredDate] = useState('');
  const [notes, setNotes] = useState('');
  const [emailOptIn, setEmailOptIn] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [submitted, setSubmitted] = useState<{ booking_url: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quoteQuery = useQuery({
    queryKey: ['quote-info', slug],
    queryFn: () => api.public.quoteInfo(slug),
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      api.public.submitQuote(slug, {
        service_name: serviceName,
        vehicle_label: vehicleLabel,
        vehicle_size: vehicleSize,
        contact_name: contactName,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        preferred_date: preferredDate,
        notes,
        email_opt_in: emailOptIn,
        website_hp: honeypot,
      }),
    onSuccess: (res) => {
      setError(null);
      setSubmitted({ booking_url: res.booking_url });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to submit quote request');
    },
  });

  if (quoteQuery.isLoading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-sm text-slate-300">
        Loading quote form...
      </div>
    );
  }

  if (quoteQuery.isError || !quoteQuery.data) {
    return (
      <div className="min-h-screen bg-slate-900 p-6 flex flex-col items-center justify-center text-center text-white">
        <Car className="h-10 w-10 text-amber-400" />
        <h1 className="mt-3 text-lg font-bold">Shop Quote Form Not Found</h1>
        <p className="mt-1 text-sm text-slate-400">Please double-check the link from the shop.</p>
      </div>
    );
  }

  const info = quoteQuery.data;

  if (submitted) {
    return (
      <div className="min-h-screen bg-slate-900 px-4 py-12 flex items-center justify-center">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl sm:p-8">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
          <h1 className="mt-3 text-xl font-bold text-slate-900">Quote Request Received!</h1>
          <p className="mt-2 text-sm text-slate-600">
            We sent an instant confirmation to <strong>{contactEmail}</strong>. Our team at{' '}
            <strong>{info.shop_name}</strong> will follow up shortly.
          </p>
          {submitted.booking_url && /^https?:\/\//i.test(submitted.booking_url) && (
            <a
              href={submitted.booking_url}
              target="_blank"
              rel="noreferrer"
              className="touch-target mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              <Calendar className="h-4 w-4" />
              Book Drop-Off Slot Now
            </a>
          )}
        </div>
      </div>
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!emailOptIn) {
      setError('Please check the consent box so we can email your quote.');
      return;
    }
    submitMutation.mutate();
  }

  return (
    <div className="min-h-screen bg-slate-900 px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-lg">
        <div className="mb-5 flex items-center justify-between text-white">
          <div className="flex items-center gap-2.5">
            {onBackToShop && (
              <button
                type="button"
                onClick={onBackToShop}
                className="touch-target flex items-center justify-center rounded-xl bg-slate-800 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                <ArrowLeft className="mr-1 h-4 w-4" /> Shop
              </button>
            )}
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-slate-950">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold sm:text-lg">{info.shop_name}</h1>
              <p className="text-xs text-slate-400">60-Second Detailing Quote</p>
            </div>
          </div>
          <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-semibold text-amber-400">
            Step {step} of 3
          </span>
        </div>

        {/* Progress Bar */}
        <div className="mb-5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-amber-500 transition-all duration-300"
            style={{ width: `${Math.round((step / 3) * 100)}%` }}
          />
        </div>

        <div className="rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700">
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-slate-900">What service do you need?</h2>
              <div className="space-y-2.5">
                {info.services.map((svc) => (
                  <button
                    key={svc.name}
                    type="button"
                    onClick={() => {
                      setServiceName(svc.name);
                      setStep(2);
                    }}
                    className={`touch-target flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition ${
                      serviceName === svc.name
                        ? 'border-amber-500 bg-amber-50'
                        : 'border-slate-200 bg-white hover:border-amber-400 hover:bg-slate-50'
                    }`}
                  >
                    <span className="text-sm font-semibold text-slate-900">{svc.name}</span>
                    <span className="font-mono text-xs font-bold text-amber-700">
                      From {formatMoney(svc.starting_price_cents, info.currency)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-slate-900">Tell us about your vehicle</h2>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Year, Make & Model *
                </label>
                <input
                  required
                  value={vehicleLabel}
                  onChange={(e) => setVehicleLabel(e.target.value)}
                  placeholder="2023 BMW M3"
                  className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Vehicle Size
                </label>
                <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {VEHICLE_SIZES.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setVehicleSize(sz)}
                      className={`touch-target rounded-xl border px-3 text-xs font-semibold transition ${
                        vehicleSize === sz
                          ? 'border-amber-500 bg-amber-50 text-amber-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Notes (Optional)
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Swirl marks, pet hair, curb rash..."
                  className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="touch-target inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" /> Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!vehicleLabel.trim()) {
                      setError('Please enter your vehicle year, make, and model.');
                      return;
                    }
                    setError(null);
                    setStep(3);
                  }}
                  className="touch-target flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400"
                >
                  Next <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <h2 className="text-lg font-bold text-slate-900">Where should we send your quote?</h2>

              {/* Hidden honeypot */}
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
                className="hidden"
                aria-hidden="true"
              />

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Your Name *
                </label>
                <input
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Jordan Lee"
                  className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Email Address *
                </label>
                <input
                  required
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="jordan@example.com"
                  className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Phone (Optional)
                  </label>
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+1 512 555 0144"
                    className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Preferred Date
                  </label>
                  <input
                    type="date"
                    value={preferredDate}
                    onChange={(e) => setPreferredDate(e.target.value)}
                    className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={emailOptIn}
                  onChange={(e) => setEmailOptIn(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                />
                <span>
                  I agree to receive quote updates and booking reminders from {info.shop_name} via
                  email. You can unsubscribe anytime.
                </span>
              </label>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="touch-target inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" /> Back
                </button>
                <button
                  type="submit"
                  disabled={submitMutation.isPending}
                  className="touch-target flex-1 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
                >
                  {submitMutation.isPending ? 'Sending...' : 'Get My Quote'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
