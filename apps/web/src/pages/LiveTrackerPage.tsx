import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Mail,
  Phone,
  Receipt,
  Star,
  Wifi,
  X,
} from 'lucide-react';
import { api, formatMoney } from '../lib/api';
import { useRealtimeSync } from '../lib/useRealtimeSync';

interface LiveTrackerPageProps {
  token: string;
  onBackToShop?: () => void;
}

export function LiveTrackerPage({ token, onBackToShop }: LiveTrackerPageProps) {
  const queryClient = useQueryClient();
  const syncStatus = useRealtimeSync({ enabled: true, publicToken: token });
  const [notesByIssue, setNotesByIssue] = useState<Record<string, string>>({});
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const trackerQuery = useQuery({
    queryKey: ['tracker', token],
    queryFn: () => api.public.track(token),
    refetchInterval: syncStatus === 'live' ? false : 15_000,
  });

  const decideMutation = useMutation({
    mutationFn: (vars: { issueId: string; decision: 'approved' | 'declined' }) =>
      api.public.decideIssue(token, vars.issueId, {
        decision: vars.decision,
        customer_note: notesByIssue[vars.issueId]?.trim() || undefined,
      }),
    onSuccess: () => {
      setDecisionError(null);
      queryClient.invalidateQueries({ queryKey: ['tracker', token] });
    },
    onError: (err) => {
      setDecisionError(err instanceof Error ? err.message : 'Unable to submit decision');
    },
  });

  if (trackerQuery.isLoading) {
    return (
      <div className="min-h-screen bg-slate-900 p-4 flex items-center justify-center text-sm text-slate-300">
        Loading live car tracker...
      </div>
    );
  }

  if (trackerQuery.isError || !trackerQuery.data) {
    return (
      <div className="min-h-screen bg-slate-900 p-6 flex flex-col items-center justify-center text-center text-white">
        <Car className="h-10 w-10 text-amber-400" />
        <h1 className="mt-3 text-lg font-bold">Car Tracker Not Found</h1>
        <p className="mt-1 max-w-xs text-sm text-slate-400">
          This tracking link may have expired or is invalid. Contact the detailing shop for help.
        </p>
        {onBackToShop && (
          <button
            type="button"
            onClick={onBackToShop}
            className="touch-target mt-4 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950"
          >
            Back to Shop CRM
          </button>
        )}
      </div>
    );
  }

  const { shop, job, events, issues, invoice } = trackerQuery.data;
  const stages = shop.bay_stages;
  const currentIdx = Math.max(
    0,
    stages.findIndex((s) => s.key === job.bay_stage),
  );
  const currentStage = stages[currentIdx];
  const progressPct = Math.round(((currentIdx + 1) / Math.max(1, stages.length)) * 100);
  const isReadyOrDone = job.pipeline_status === 'ready' || job.pipeline_status === 'delivered';
  const pendingIssues = issues.filter((i) => i.status === 'pending');
  const decidedIssues = issues.filter((i) => i.status !== 'pending');

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      {/* Dark Slate Top Header & Hero */}
      <div className="bg-slate-900 px-4 pb-8 pt-4 text-white sm:px-6">
        <div className="mx-auto max-w-xl">
          <div className="flex items-center justify-between gap-2">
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
              <div>
                <p className="text-sm font-bold">{shop.name}</p>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Wifi className="h-3 w-3 text-emerald-400" />
                  <span>{syncStatus === 'live' ? 'Live Updates Active' : 'Auto-Refreshing'}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {shop.phone && (
                <a
                  href={`tel:${shop.phone}`}
                  className="touch-target flex items-center justify-center rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
                >
                  <Phone className="mr-1.5 h-3.5 w-3.5 text-amber-400" /> Call
                </a>
              )}
              {shop.email && (
                <a
                  href={`mailto:${shop.email}`}
                  className="touch-target flex items-center justify-center rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
                >
                  <Mail className="h-3.5 w-3.5 text-amber-400" />
                </a>
              )}
            </div>
          </div>

          <div className="mt-6 rounded-2xl border border-slate-800 bg-slate-800/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${
                  isReadyOrDone
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {currentStage?.label ?? job.bay_stage}
              </span>
              {job.plate_or_ref && (
                <span className="rounded-md bg-slate-900 px-2.5 py-0.5 font-mono text-xs text-slate-300">
                  {job.plate_or_ref}
                </span>
              )}
            </div>

            <h1 className="mt-3 text-xl font-bold tracking-tight sm:text-2xl">
              {job.vehicle_label}
            </h1>
            <p className="mt-1 text-sm text-slate-300">{job.service_name}</p>

            <div className="mt-4">
              <div className="flex justify-between text-xs text-slate-400">
                <span>
                  Step {currentIdx + 1} of {stages.length}
                </span>
                <span>{progressPct}%</span>
              </div>
              <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    isReadyOrDone ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {job.estimated_ready_at && !isReadyOrDone && (
              <div className="mt-4 flex items-center gap-2 text-xs text-slate-300">
                <Clock className="h-4 w-4 text-amber-400" />
                <span>Estimated Ready: {job.estimated_ready_at.slice(0, 16)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Cards */}
      <div className="mx-auto -mt-4 max-w-xl space-y-4 px-4 sm:px-6">
        {/* Pending Issue Approval Banner(s) */}
        {pendingIssues.map((issue) => (
          <section
            key={issue.id}
            className="rounded-2xl border-2 border-amber-400 bg-white p-5 shadow-md"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                <AlertTriangle className="h-3.5 w-3.5" />
                Permission Requested by Shop
              </span>
              {issue.amount_cents > 0 && (
                <span className="font-mono text-base font-bold text-slate-900">
                  +{formatMoney(issue.amount_cents, shop.currency)}
                </span>
              )}
            </div>

            <h2 className="mt-3 text-base font-bold text-slate-900">{issue.title}</h2>
            <p className="mt-1 text-sm text-slate-600">{issue.description}</p>

            {issue.photo_url && (
              <img
                src={issue.photo_url}
                alt={issue.title}
                className="mt-3 max-h-64 w-full rounded-xl border border-slate-200 object-cover"
              />
            )}

            <input
              value={notesByIssue[issue.id] ?? ''}
              onChange={(e) =>
                setNotesByIssue((prev) => ({ ...prev, [issue.id]: e.target.value }))
              }
              placeholder="Optional note for technician..."
              className="touch-target mt-3 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-amber-500 focus:outline-none"
            />

            {decisionError && (
              <p className="mt-2 text-xs font-medium text-red-600">{decisionError}</p>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={decideMutation.isPending}
                onClick={() => decideMutation.mutate({ issueId: issue.id, decision: 'declined' })}
                className="touch-target inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <X className="h-4 w-4" /> Decline
              </button>
              <button
                type="button"
                disabled={decideMutation.isPending}
                onClick={() => decideMutation.mutate({ issueId: issue.id, decision: 'approved' })}
                className="touch-target inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                <Check className="h-4 w-4" />
                {issue.amount_cents > 0
                  ? `Approve (+${formatMoney(issue.amount_cents, shop.currency)})`
                  : 'Approve'}
              </button>
            </div>
          </section>
        ))}

        {/* Pickup & Review Card when Ready or Delivered */}
        {isReadyOrDone && (
          <section className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-emerald-900">
              {job.pipeline_status === 'delivered'
                ? 'Vehicle Delivered — Thank You!'
                : 'Your Vehicle Is Ready for Pickup!'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Please inspect your vehicle at pickup and let our team know right away if anything
              needs a quick touch-up.
            </p>
            {shop.google_review_url && /^(https?:\/\/|\/r\/)/i.test(shop.google_review_url) && (
              <a
                href={shop.google_review_url}
                target="_blank"
                rel="noreferrer"
                className="touch-target mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400"
              >
                <Star className="h-4 w-4" />
                Leave Us a Google Review
              </a>
            )}
          </section>
        )}

        {/* Vertical Progress Stepper */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Work Progress
          </h2>
          <div className="mt-4 space-y-3">
            {stages.map((stage, idx) => {
              const completed = idx <= currentIdx;
              const isCurrent = idx === currentIdx;
              const matchedEvent = events.find(
                (e) => e.title.toLowerCase() === stage.label.toLowerCase(),
              );
              return (
                <div key={stage.key} className="flex items-start gap-3">
                  <div
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isCurrent
                        ? 'bg-amber-500 text-slate-950 ring-4 ring-amber-500/20'
                        : completed
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {completed && !isCurrent ? '✓' : idx + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-semibold ${
                        completed ? 'text-slate-900' : 'text-slate-400'
                      }`}
                    >
                      {stage.label}
                    </p>
                    {matchedEvent?.detail && (
                      <p className="text-xs text-slate-500">{matchedEvent.detail}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Decided Shop Findings */}
        {decidedIssues.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Shop Findings & Approvals
            </h2>
            <div className="mt-3 space-y-2.5">
              {decidedIssues.map((issue) => (
                <div
                  key={issue.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{issue.title}</p>
                    <p className="text-xs text-slate-500">
                      {issue.amount_cents > 0
                        ? formatMoney(issue.amount_cents, shop.currency)
                        : 'Advisory'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                      issue.status === 'approved'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {issue.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Invoice Summary */}
        {invoice && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Service Summary ({invoice.invoice_number})
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold capitalize text-slate-700">
                <Receipt className="h-3.5 w-3.5" />
                {invoice.payment_status.replace('_', ' ')}
              </span>
            </div>
            <div className="mt-3 space-y-2">
              {invoice.items.map((item) => (
                <div key={item.id} className="flex items-center justify-between text-sm">
                  <span className="text-slate-700">{item.description}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatMoney(item.amount_cents, shop.currency)}
                  </span>
                </div>
              ))}
              {invoice.discount_cents > 0 && (
                <div className="flex items-center justify-between text-xs text-emerald-700">
                  <span>Discount</span>
                  <span className="font-mono">
                    -{formatMoney(invoice.discount_cents, shop.currency)}
                  </span>
                </div>
              )}
              {invoice.tax_cents > 0 && (
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Tax</span>
                  <span className="font-mono">{formatMoney(invoice.tax_cents, shop.currency)}</span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                <span className="text-sm font-bold text-slate-900">Total</span>
                <span className="font-mono text-lg font-bold text-slate-900">
                  {formatMoney(invoice.total_cents, shop.currency)}
                </span>
              </div>
            </div>
          </section>
        )}

        {/* Aftercare Guide */}
        {isReadyOrDone && shop.aftercare_tips.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Aftercare Tips
            </h2>
            <ul className="mt-3 space-y-2">
              {shop.aftercare_tips.map((tip, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-slate-700">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
