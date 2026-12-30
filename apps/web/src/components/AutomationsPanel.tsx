import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, Play, Zap } from 'lucide-react';
import { api, buildQuoteUrl } from '../lib/api';

interface AutomationsPanelProps {
  slug: string;
  onOpenQuoteForm: (slug: string) => void;
}

const WORKFLOW_LABELS: Record<string, string> = {
  lead_followup_1: 'Lead Follow-Up (Day 2)',
  lead_followup_2: 'Lead Follow-Up (Day 5)',
  review_1: 'Direct Google Review (+2h)',
  review_2: 'Google Review Reminder (+72h)',
  reactivation_180d: '6-Month Maintenance Check-In',
};

export function AutomationsPanel({ slug, onOpenQuoteForm }: AutomationsPanelProps) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [runSummary, setRunSummary] = useState<string | null>(null);

  const queueQuery = useQuery({
    queryKey: ['automations'],
    queryFn: api.automations.list,
    refetchInterval: 20_000,
  });

  const runDueMutation = useMutation({
    mutationFn: api.automations.runDue,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['automations'] });
      setRunSummary(
        `Processed ${res.processed}: ${res.sent} sent, ${res.cancelled} cancelled, ${res.deferred} deferred to daytime.`,
      );
    },
  });

  const quoteUrl = buildQuoteUrl(slug);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(quoteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  const items = queueQuery.data ?? [];

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 p-4 sm:p-6 space-y-5">
      {/* Shareable 60-Second Quote Funnel Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              60-Second Client Quote Link
            </h2>
            <p className="text-xs text-slate-500">
              Put this link on your website, Google Business Profile, and Instagram bio to capture
              leads automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenQuoteForm(slug)}
            className="touch-target inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
          >
            <ExternalLink className="h-4 w-4" /> Open Quote Form
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <div className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 font-mono text-xs text-slate-700 break-all">
            {quoteUrl}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="touch-target inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
        </div>
      </section>

      {/* Cron Automation Queue */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">
              Scheduled Automations Queue ({items.length})
            </h2>
          </div>
          <button
            type="button"
            disabled={runDueMutation.isPending}
            onClick={() => runDueMutation.mutate()}
            className="touch-target inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Play className="h-3.5 w-3.5 text-emerald-600" />
            {runDueMutation.isPending ? 'Running...' : 'Run Due Now'}
          </button>
        </div>

        {runSummary && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
            {runSummary}
          </div>
        )}

        {items.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No scheduled automations yet. Submit a quote on the Quote Form or mark a car{' '}
            <strong>Delivered</strong> to trigger follow-ups and Google review reminders.
          </p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">
                    {WORKFLOW_LABELS[item.workflow_type] ?? item.workflow_type}
                  </p>
                  <p className="truncate text-xs text-slate-600">
                    {item.contact_name} • {item.vehicle_label}
                  </p>
                  <p className="font-mono text-[11px] text-slate-400">
                    Run after (UTC): {item.run_after}
                  </p>
                </div>
                <span
                  className={`w-fit rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${
                    item.status === 'sent'
                      ? 'bg-emerald-100 text-emerald-800'
                      : item.status === 'cancelled'
                        ? 'bg-slate-200 text-slate-700'
                        : item.status === 'failed'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
