import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  Phone,
  Send,
} from 'lucide-react';
import type { BayStageConfig, JobSummary } from '@crm/shared';
import { api, formatMoney } from '../lib/api';
import { InvoiceEditor } from './InvoiceEditor';
import { RaiseIssueModal } from './RaiseIssueModal';

interface JobWorkspaceProps {
  jobId: string;
  stages: BayStageConfig[];
  currency: string;
  onBack?: () => void;
  onSendTracker: (job: JobSummary) => void;
  onOpenTrackerPreview: (publicToken: string) => void;
}

export function JobWorkspace({
  jobId,
  stages,
  currency,
  onBack,
  onSendTracker,
  onOpenTrackerPreview,
}: JobWorkspaceProps) {
  const queryClient = useQueryClient();
  const [stageNote, setStageNote] = useState('');
  const [showIssueModal, setShowIssueModal] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['job', jobId],
    queryFn: () => api.jobs.get(jobId),
    refetchInterval: 15_000,
  });

  const stageMutation = useMutation({
    mutationFn: (bayStage: string) =>
      api.jobs.updateStage(jobId, {
        bay_stage: bayStage,
        note: stageNote.trim() || undefined,
      }),
    onSuccess: (updated) => {
      setStageNote('');
      queryClient.setQueryData(['job', jobId], updated);
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4 p-4 sm:p-6">
        <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
        <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="p-6 text-center">
        <p className="text-sm font-medium text-red-600">Unable to load job details.</p>
        <button
          type="button"
          onClick={() => detailQuery.refetch()}
          className="touch-target mt-3 rounded-xl border border-slate-300 px-4 text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  const { job, events, issues, invoice, notes } = detailQuery.data;
  const currentIdx = Math.max(
    0,
    stages.findIndex((s) => s.key === job.bay_stage),
  );
  const nextStage = currentIdx < stages.length - 1 ? stages[currentIdx + 1] : null;

  return (
    <div className="flex h-full flex-col bg-slate-50">
      {/* Sticky Workspace Header */}
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="touch-target flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
              aria-label="Back to board"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-bold text-slate-900">{job.asset_label}</h2>
              {job.plate_or_ref && (
                <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                  {job.plate_or_ref}
                </span>
              )}
            </div>
            <p className="truncate text-xs text-slate-500">
              {job.contact_name} • {job.service_name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowIssueModal(true)}
            className="touch-target inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-900 hover:bg-amber-100"
          >
            <Camera className="h-4 w-4 text-amber-600" />
            <span className="hidden sm:inline">+ Issue</span>
          </button>
          <button
            type="button"
            onClick={() => onSendTracker(job)}
            className="touch-target inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Send className="h-4 w-4 text-amber-400" />
            <span className="hidden sm:inline">Send Tracker</span>
            <span className="sm:hidden">Share</span>
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4 pb-28 sm:p-6 md:pb-6">
        {/* Live Bay Stage Stepper */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Live Car Tracker Stage
            </h3>
            <button
              type="button"
              onClick={() => onOpenTrackerPreview(job.public_token)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:underline"
            >
              Customer View <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {stages.map((stage, idx) => {
              const isCurrent = stage.key === job.bay_stage;
              const isDone = idx < currentIdx;
              return (
                <button
                  key={stage.key}
                  type="button"
                  disabled={stageMutation.isPending}
                  onClick={() => stageMutation.mutate(stage.key)}
                  className={`touch-target flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    isCurrent
                      ? 'border-amber-500 bg-amber-50 text-amber-950 ring-2 ring-amber-500/20'
                      : isDone
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                        isCurrent
                          ? 'bg-amber-500 text-slate-950'
                          : isDone
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {isDone ? '✓' : idx + 1}
                    </span>
                    {stage.label}
                  </span>
                  {isCurrent && (
                    <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                      Current
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {stageMutation.isError && (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {stageMutation.error instanceof Error
                ? stageMutation.error.message
                : 'Failed to update stage. Please retry.'}
            </div>
          )}

          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              value={stageNote}
              onChange={(e) => setStageNote(e.target.value)}
              placeholder="Optional customer-visible update note..."
              className="touch-target flex-1 rounded-xl border border-slate-300 px-3.5 text-sm focus:border-amber-500 focus:outline-none"
            />
            {nextStage && (
              <button
                type="button"
                disabled={stageMutation.isPending}
                onClick={() => stageMutation.mutate(nextStage.key)}
                className="touch-target inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
              >
                {stageMutation.isPending ? 'Updating...' : `Advance: ${nextStage.label}`}
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </section>

        {/* Issue / Add-On Requests */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Issue & Add-On Approvals ({issues.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowIssueModal(true)}
              className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              + Raise Issue
            </button>
          </div>

          {issues.length === 0 ? (
            <p className="mt-2.5 text-xs text-slate-500">
              No issues raised. Tap <span className="font-semibold">+ Raise Issue</span> if you spot
              curb rash, deep scratches, or repairs needing customer permission.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {issues.map((issue) => (
                <div
                  key={issue.id}
                  className="flex gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
                >
                  {issue.photo_url && (
                    <img
                      src={issue.photo_url}
                      alt={issue.title}
                      className="h-16 w-16 shrink-0 rounded-lg object-cover border border-slate-200"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <p className="text-sm font-bold text-slate-900">{issue.title}</p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${
                          issue.status === 'approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : issue.status === 'declined'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {issue.status}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600">{issue.description}</p>
                    <div className="mt-1.5 flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-slate-900">
                        {issue.amount_cents > 0
                          ? `+${formatMoney(issue.amount_cents, currency)}`
                          : 'Advisory ($0)'}
                      </span>
                      {issue.customer_note && (
                        <span className="italic text-slate-500">Note: "{issue.customer_note}"</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Customer & Editable Invoice Grid */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Customer</h3>
            <p className="mt-2 text-base font-bold text-slate-900">{job.contact_name}</p>
            <div className="mt-2 space-y-1.5 text-sm text-slate-600">
              {job.contact_phone && (
                <a
                  href={`tel:${job.contact_phone}`}
                  className="inline-flex items-center gap-1.5 font-medium text-blue-600 hover:underline"
                >
                  <Phone className="h-4 w-4" /> {job.contact_phone}
                </a>
              )}
              {job.contact_email && <p>{job.contact_email}</p>}
              {notes && (
                <p className="mt-2 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
                  Shop Note: {notes}
                </p>
              )}
            </div>
          </section>

          {invoice && (
            <InvoiceEditor
              jobId={job.id}
              invoice={invoice}
              currency={currency}
              customerEmail={job.contact_email}
            />
          )}
        </div>

        {/* Activity Timeline */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Activity Timeline
          </h3>
          <div className="mt-3 space-y-3">
            {events.map((ev) => (
              <div key={ev.id} className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">{ev.title}</p>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-slate-400">
                      <Clock className="h-3 w-3" />
                      {ev.created_at.slice(0, 16)}
                    </span>
                  </div>
                  {ev.detail && <p className="text-xs text-slate-600">{ev.detail}</p>}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <RaiseIssueModal
        open={showIssueModal}
        jobId={job.id}
        currency={currency}
        onClose={() => setShowIssueModal(false)}
      />
    </div>
  );
}
