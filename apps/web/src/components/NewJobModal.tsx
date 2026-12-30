import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import type { BayStageConfig, PipelineStatus } from '@crm/shared';
import { api } from '../lib/api';

interface NewJobModalProps {
  open: boolean;
  stages: BayStageConfig[];
  currency: string;
  onClose: () => void;
  onCreated: (jobId: string) => void;
}

export function NewJobModal({ open, stages, currency, onClose, onCreated }: NewJobModalProps) {
  const queryClient = useQueryClient();
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [vehicleLabel, setVehicleLabel] = useState('');
  const [plateOrRef, setPlateOrRef] = useState('');
  const [serviceName, setServiceName] = useState('Full Interior & Exterior Detail');
  const [priceDollars, setPriceDollars] = useState('349');
  const [pipelineStatus, setPipelineStatus] = useState<PipelineStatus>('in_bay');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: api.jobs.create,
    onSuccess: (detail) => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      setContactName('');
      setContactPhone('');
      setContactEmail('');
      setVehicleLabel('');
      setPlateOrRef('');
      setNotes('');
      setError(null);
      onCreated(detail.job.id);
      onClose();
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Failed to create job');
    },
  });

  if (!open) return null;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsedPrice = Math.round(Number(priceDollars || 0) * 100);
    createMutation.mutate({
      contact_name: contactName,
      contact_phone: contactPhone,
      contact_email: contactEmail,
      vehicle_label: vehicleLabel,
      plate_or_ref: plateOrRef,
      service_name: serviceName,
      base_price_cents: Number.isFinite(parsedPrice) ? parsedPrice : 0,
      pipeline_status: pipelineStatus,
      bay_stage: stages[0]?.key ?? 'dropped_off',
      notes,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl sm:p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Check In New Car / Job</h2>
            <p className="text-xs text-slate-500">Generates a live tracker link & invoice automatically</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="touch-target flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Customer Name *
            </label>
            <input
              required
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Alex Morgan"
              className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Phone (for SMS/WhatsApp)
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+1 512 555 0140"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Email
              </label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="alex@example.com"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Car (Year Make Model) *
              </label>
              <input
                required
                value={vehicleLabel}
                onChange={(e) => setVehicleLabel(e.target.value)}
                placeholder="2023 Audi RS5 (Nardo Grey)"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Plate / Ref
              </label>
              <input
                value={plateOrRef}
                onChange={(e) => setPlateOrRef(e.target.value)}
                placeholder="TX-8821"
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 font-mono text-base uppercase focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Service Package *
              </label>
              <input
                required
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Price ({currency})
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={priceDollars}
                onChange={(e) => setPriceDollars(e.target.value)}
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 font-mono text-base focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Board Column
              </label>
              <select
                value={pipelineStatus}
                onChange={(e) => setPipelineStatus(e.target.value as PipelineStatus)}
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base focus:border-amber-500 focus:outline-none"
              >
                <option value="new_lead">New Lead</option>
                <option value="booked">Booked</option>
                <option value="in_bay">In Bay (Working Now)</option>
                <option value="ready">Ready for Pickup</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Notes
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Keys in box 2..."
                className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="touch-target flex-1 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="touch-target flex-1 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {createMutation.isPending ? 'Saving...' : 'Create Job'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
