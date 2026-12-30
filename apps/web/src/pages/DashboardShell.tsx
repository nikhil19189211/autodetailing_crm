import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Car,
  ClipboardList,
  LogOut,
  Plus,
  PlusCircle,
  Search,
  Send,
  Settings,
  Undo2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import {
  PIPELINE_COLUMNS,
  type AuthSessionResponse,
  type JobSummary,
  type PipelineStatus,
} from '@crm/shared';
import { AutomationsPanel } from '../components/AutomationsPanel';
import { JobWorkspace } from '../components/JobWorkspace';
import { NewJobModal } from '../components/NewJobModal';
import { SendTrackerSheet } from '../components/SendTrackerSheet';
import { SettingsPanel } from '../components/SettingsPanel';
import { api, formatMoney } from '../lib/api';
import { useRealtimeSync } from '../lib/useRealtimeSync';

interface DashboardShellProps {
  session: AuthSessionResponse;
  onLogout: () => void;
  onBusinessUpdated: (updated: AuthSessionResponse['business']) => void;
  onOpenTrackerPreview: (publicToken: string) => void;
  onOpenQuoteForm: (slug: string) => void;
}

type NavTab = 'bays' | 'leads' | 'automations' | 'settings';
type MobileFilter = 'active' | PipelineStatus | 'all';

export function DashboardShell({
  session,
  onLogout,
  onBusinessUpdated,
  onOpenTrackerPreview,
  onOpenQuoteForm,
}: DashboardShellProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<NavTab>('bays');
  const [mobileFilter, setMobileFilter] = useState<MobileFilter>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [trackerSheetJob, setTrackerSheetJob] = useState<JobSummary | null>(null);
  const [undoToast, setUndoToast] = useState<{
    toastId: number;
    jobId: string;
    prevPipeline: PipelineStatus;
    prevBayStage: string;
    label: string;
  } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const syncStatus = useRealtimeSync({ enabled: true });

  const jobsQuery = useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.jobs.list(),
    refetchInterval: syncStatus === 'live' ? false : 15_000,
  });

  const advanceMutation = useMutation({
    mutationFn: (vars: { job: JobSummary; nextBayStage: string; nextPipeline?: PipelineStatus }) =>
      api.jobs.updateStage(vars.job.id, {
        bay_stage: vars.nextBayStage,
        pipeline_status: vars.nextPipeline,
      }),
    onSuccess: (updated, vars) => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      queryClient.setQueryData(['job', vars.job.id], updated);
      const toastId = Date.now();
      setUndoToast({
        toastId,
        jobId: vars.job.id,
        prevPipeline: vars.job.pipeline_status,
        prevBayStage: vars.job.bay_stage,
        label: updated.job.asset_label,
      });
      window.setTimeout(() => {
        setUndoToast((cur) => (cur?.toastId === toastId ? null : cur));
      }, 5000);
    },
  });

  const undoMutation = useMutation({
    mutationFn: (undo: NonNullable<typeof undoToast>) =>
      api.jobs.updateStage(undo.jobId, {
        pipeline_status: undo.prevPipeline,
        bay_stage: undo.prevBayStage,
        note: 'Reverted accidental stage change.',
      }),
    onSuccess: (updated, undo) => {
      setUndoToast(null);
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      queryClient.setQueryData(['job', undo.jobId], updated);
    },
  });

  const { business, user } = session;
  const stages = business.niche_config.bay_stages;
  const allJobs = jobsQuery.data ?? [];

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allJobs.filter((j) => {
      if (q) {
        const hay = `${j.asset_label} ${j.plate_or_ref ?? ''} ${j.contact_name} ${j.service_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (activeTab === 'leads') {
        return j.pipeline_status === 'new_lead' || j.pipeline_status === 'booked';
      }
      if (mobileFilter === 'active') {
        return j.pipeline_status === 'in_bay' || j.pipeline_status === 'ready';
      }
      if (mobileFilter !== 'all') {
        return j.pipeline_status === mobileFilter;
      }
      return true;
    });
  }, [allJobs, searchQuery, activeTab, mobileFilter]);

  const counts = useMemo(() => {
    let inBay = 0;
    let ready = 0;
    let leads = 0;
    let pendingIssues = 0;
    for (const j of allJobs) {
      if (j.pipeline_status === 'in_bay') inBay += 1;
      if (j.pipeline_status === 'ready') ready += 1;
      if (j.pipeline_status === 'new_lead' || j.pipeline_status === 'booked') leads += 1;
      pendingIssues += j.pending_issue_count;
    }
    return { inBay, ready, leads, pendingIssues };
  }, [allJobs]);

  function getNextBayStage(currentKey: string): string | null {
    const idx = stages.findIndex((s) => s.key === currentKey);
    if (idx === -1) return stages[0]?.key ?? null;
    return idx < stages.length - 1 ? stages[idx + 1].key : null;
  }

  function getStageLabel(key: string): string {
    return stages.find((s) => s.key === key)?.label ?? key;
  }

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await api.logout();
    } finally {
      onLogout();
    }
  }

  function renderJobCard(job: JobSummary, compact = false) {
    const nextStageKey = getNextBayStage(job.bay_stage);
    const isSelected = selectedJobId === job.id;
    return (
      <div
        key={job.id}
        onClick={() => setSelectedJobId(job.id)}
        className={`cursor-pointer rounded-2xl border bg-white p-4 shadow-sm transition ${
          isSelected
            ? 'border-amber-500 ring-2 ring-amber-500/20'
            : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900">{job.asset_label}</h3>
            <p className="truncate text-xs text-slate-500">
              {job.contact_name} • {job.service_name}
            </p>
          </div>
          {job.plate_or_ref && (
            <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
              {job.plate_or_ref}
            </span>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                job.pipeline_status === 'ready' || job.pipeline_status === 'delivered'
                  ? 'bg-emerald-50 text-emerald-700'
                  : job.pipeline_status === 'in_bay'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-blue-50 text-blue-700'
              }`}
            >
              {getStageLabel(job.bay_stage)}
            </span>
            {job.pending_issue_count > 0 && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                {job.pending_issue_count} Waiting
              </span>
            )}
          </div>
          <span className="font-mono text-xs font-bold text-slate-800">
            {formatMoney(job.invoice_total_cents, business.currency)}
          </span>
        </div>

        {!compact && (
          <div
            className="mt-3 grid grid-cols-2 gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            {nextStageKey ? (
              <button
                type="button"
                disabled={advanceMutation.isPending}
                onClick={() => advanceMutation.mutate({ job, nextBayStage: nextStageKey })}
                className="touch-target inline-flex items-center justify-center gap-1 rounded-xl bg-amber-500 px-3 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                Advance <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <span className="touch-target inline-flex items-center justify-center rounded-xl bg-emerald-50 px-3 text-xs font-semibold text-emerald-700">
                Completed
              </span>
            )}
            <button
              type="button"
              onClick={() => setTrackerSheetJob(job)}
              className="touch-target inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Send className="h-3.5 w-3.5 text-slate-600" />
              Send Link
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 md:flex">
      {/* Tablet Icon Rail (md) & Desktop Sidebar (lg+) */}
      <aside className="hidden md:flex md:w-20 lg:w-60 md:shrink-0 md:flex-col md:border-r md:border-slate-200 md:bg-slate-900 md:text-white">
        <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-slate-950">
            <Car className="h-5 w-5" />
          </div>
          <div className="hidden lg:block min-w-0">
            <p className="truncate text-sm font-bold">{business.name}</p>
            <p className="text-xs text-slate-400">
              {business.country} • {business.currency}
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {[
            { id: 'bays' as const, label: 'Shop Board', icon: Car },
            { id: 'leads' as const, label: 'Leads & Booked', icon: ClipboardList },
            { id: 'automations' as const, label: 'Automations', icon: Zap },
            { id: 'settings' as const, label: 'Settings', icon: Settings },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`touch-target flex w-full items-center justify-center lg:justify-start gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="hidden lg:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-3">
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="touch-target flex w-full items-center justify-center lg:justify-start gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-5 w-5 shrink-0" />
            <span className="hidden lg:inline">{loggingOut ? 'Signing out...' : 'Sign Out'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col pb-24 md:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="md:hidden flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-slate-950">
              <Car className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-base font-bold text-slate-900">{business.name}</h1>
              <p className="text-xs text-slate-500">
                {user.name} ({user.role})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                syncStatus === 'live'
                  ? 'bg-emerald-50 text-emerald-700'
                  : syncStatus === 'offline'
                    ? 'bg-red-50 text-red-700'
                    : 'bg-amber-50 text-amber-800'
              }`}
            >
              <Wifi className="h-3.5 w-3.5" />
              {syncStatus === 'live' ? 'Live Sync' : syncStatus === 'offline' ? 'Offline' : 'Syncing'}
            </span>

            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="hidden md:inline-flex touch-target items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              <Plus className="h-4 w-4" />
              New Job
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="md:hidden touch-target inline-flex items-center justify-center rounded-xl border border-slate-200 px-3 text-slate-600"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {activeTab === 'automations' ? (
          <AutomationsPanel slug={business.slug} onOpenQuoteForm={onOpenQuoteForm} />
        ) : activeTab === 'settings' ? (
          <SettingsPanel
            business={business}
            userRole={user.role}
            onBusinessUpdated={onBusinessUpdated}
          />
        ) : (
          <main className="flex flex-1 flex-col p-4 sm:p-6 space-y-4">
            {/* Search & Mobile Filter Pills */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 lg:max-w-md">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search plate, car, or customer..."
                  className="touch-target w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 text-sm focus:border-amber-500 focus:outline-none"
                />
              </div>

              {/* Mobile & Tablet Filter Pills */}
              <div className="flex gap-2 overflow-x-auto pb-1 lg:hidden">
                {[
                  { key: 'active' as const, label: `Active (${counts.inBay + counts.ready})` },
                  { key: 'in_bay' as const, label: `In Bay (${counts.inBay})` },
                  { key: 'ready' as const, label: `Ready (${counts.ready})` },
                  { key: 'booked' as const, label: `Leads/Booked (${counts.leads})` },
                  { key: 'all' as const, label: `All (${allJobs.length})` },
                ].map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setMobileFilter(pill.key)}
                    className={`touch-target shrink-0 rounded-full px-4 text-xs font-semibold transition ${
                      mobileFilter === pill.key
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              {/* Desktop KPI Strip */}
              <div className="hidden lg:flex items-center gap-3 text-xs font-semibold">
                <span className="rounded-xl border border-slate-200 bg-white px-3.5 py-2">
                  In Bay: <strong className="text-amber-600">{counts.inBay}</strong>
                </span>
                <span className="rounded-xl border border-slate-200 bg-white px-3.5 py-2">
                  Ready: <strong className="text-emerald-600">{counts.ready}</strong>
                </span>
                <span className="rounded-xl border border-slate-200 bg-white px-3.5 py-2">
                  Leads/Booked: <strong className="text-blue-600">{counts.leads}</strong>
                </span>
              </div>
            </div>

            {/* Mobile (< 768px): 1-Column Card Stack */}
            <div className="space-y-3 md:hidden">
              {jobsQuery.isLoading ? (
                <div className="h-32 animate-pulse rounded-2xl bg-slate-200" />
              ) : filteredJobs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                  <p className="text-sm font-medium text-slate-600">No matching cars found.</p>
                  <button
                    type="button"
                    onClick={() => setShowNewModal(true)}
                    className="touch-target mt-3 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950"
                  >
                    + Check In a Car
                  </button>
                </div>
              ) : (
                filteredJobs.map((job) => renderJobCard(job))
              )}
            </div>

            {/* Tablet (768px - 1023px): Split Master-Detail */}
            <div className="hidden md:grid lg:hidden md:grid-cols-12 md:gap-4 md:flex-1">
              <div className="col-span-5 space-y-3 overflow-y-auto pr-1">
                {filteredJobs.map((job) => renderJobCard(job, true))}
              </div>
              <div className="col-span-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                {selectedJobId ? (
                  <JobWorkspace
                    jobId={selectedJobId}
                    stages={stages}
                    currency={business.currency}
                    onSendTracker={setTrackerSheetJob}
                    onOpenTrackerPreview={onOpenTrackerPreview}
                  />
                ) : (
                  <div className="flex h-full min-h-[360px] flex-col items-center justify-center p-6 text-center text-slate-500">
                    <Car className="h-10 w-10 text-slate-300" />
                    <p className="mt-2 text-sm font-medium">Tap any car on the left to manage bays</p>
                  </div>
                )}
              </div>
            </div>

            {/* Desktop (>= 1024px): 5-Column Kanban (Shop Board) or 2-Column Leads View */}
            {activeTab === 'leads' ? (
              <div className="hidden lg:grid lg:grid-cols-2 lg:gap-4 lg:flex-1">
                {PIPELINE_COLUMNS.filter((c) => c.key === 'new_lead' || c.key === 'booked').map((col) => {
                  const colJobs = filteredJobs.filter((j) => j.pipeline_status === col.key);
                  return (
                    <div
                      key={col.key}
                      className="flex flex-col rounded-2xl border border-slate-200 bg-slate-100/70 p-3"
                    >
                      <div className="mb-3 flex items-center justify-between px-1.5">
                        <span className="text-xs font-bold uppercase tracking-wide text-slate-700">
                          {col.label}
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-slate-600">
                          {colJobs.length}
                        </span>
                      </div>
                      <div className="space-y-3">{colJobs.map((job) => renderJobCard(job))}</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="hidden lg:grid lg:grid-cols-5 lg:gap-3 lg:flex-1">
                {PIPELINE_COLUMNS.map((col) => {
                  const colJobs = filteredJobs.filter((j) => j.pipeline_status === col.key);
                  return (
                    <div
                      key={col.key}
                      className="flex flex-col rounded-2xl border border-slate-200 bg-slate-100/70 p-2.5"
                    >
                      <div className="mb-2.5 flex items-center justify-between px-1.5">
                        <span className="text-xs font-bold uppercase tracking-wide text-slate-700">
                          {col.label}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-600">
                          {colJobs.length}
                        </span>
                      </div>
                      <div className="space-y-2.5">
                        {colJobs.map((job) => renderJobCard(job))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </main>
        )}
      </div>

      {/* Mobile & Desktop Job Detail Fullscreen / Slide-Over Drawer */}
      {selectedJobId && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/50 md:hidden lg:flex">
          <div className="h-full w-full bg-white shadow-2xl lg:max-w-xl">
            <div className="hidden lg:flex items-center justify-end border-b border-slate-100 px-4 py-2">
              <button
                type="button"
                onClick={() => setSelectedJobId(null)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" /> Close Drawer
              </button>
            </div>
            <JobWorkspace
              jobId={selectedJobId}
              stages={stages}
              currency={business.currency}
              onBack={() => setSelectedJobId(null)}
              onSendTracker={setTrackerSheetJob}
              onOpenTrackerPreview={onOpenTrackerPreview}
            />
          </div>
        </div>
      )}

      {/* 5-Second Undo Toast */}
      {undoToast && (
        <div className="fixed bottom-20 left-4 right-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-xl md:bottom-6">
          <span className="truncate">Updated {undoToast.label}</span>
          <button
            type="button"
            onClick={() => undoMutation.mutate(undoToast)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950"
          >
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
        </div>
      )}

      {/* Mobile Fixed Bottom Tab Bar (< 768px) */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 flex border-t border-slate-200 bg-white md:hidden">
        <button
          type="button"
          onClick={() => setActiveTab('bays')}
          className={`touch-target flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium ${
            activeTab === 'bays' ? 'text-amber-600' : 'text-slate-600'
          }`}
        >
          <Car className="h-5 w-5" />
          <span>Bays</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('leads')}
          className={`touch-target flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium ${
            activeTab === 'leads' ? 'text-amber-600' : 'text-slate-600'
          }`}
        >
          <ClipboardList className="h-5 w-5" />
          <span>Leads</span>
        </button>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="touch-target flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-bold text-amber-600"
        >
          <PlusCircle className="h-5 w-5" />
          <span>+ New</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('automations')}
          className={`touch-target flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium ${
            activeTab === 'automations' ? 'text-amber-600' : 'text-slate-600'
          }`}
        >
          <Zap className="h-5 w-5" />
          <span>Auto</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`touch-target flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium ${
            activeTab === 'settings' ? 'text-amber-600' : 'text-slate-600'
          }`}
        >
          <Settings className="h-5 w-5" />
          <span>Setup</span>
        </button>
      </nav>

      <NewJobModal
        open={showNewModal}
        stages={stages}
        currency={business.currency}
        onClose={() => setShowNewModal(false)}
        onCreated={(id) => setSelectedJobId(id)}
      />

      <SendTrackerSheet
        job={trackerSheetJob}
        shopName={business.name}
        onClose={() => setTrackerSheetJob(null)}
        onOpenPreview={(tok) => {
          setTrackerSheetJob(null);
          onOpenTrackerPreview(tok);
        }}
      />
    </div>
  );
}
