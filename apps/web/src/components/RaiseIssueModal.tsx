import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, Loader2, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { compressIssuePhoto, type CompressedImage } from '../lib/image';

interface RaiseIssueModalProps {
  open: boolean;
  jobId: string;
  currency: string;
  onClose: () => void;
}

const QUICK_ISSUE_CHIPS = [
  'Rim Curb Rash Repair',
  'Deep Scratch Correction',
  'Heavy Pet Hair / Stain',
  'Steering / Suspension Note',
  'Headlight Restoration',
];

export function RaiseIssueModal({ open, jobId, currency, onClose }: RaiseIssueModalProps) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priceDollars, setPriceDollars] = useState('150');
  const [requiresApproval, setRequiresApproval] = useState(true);
  const [compressed, setCompressed] = useState<CompressedImage | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (compressed?.previewUrl) URL.revokeObjectURL(compressed.previewUrl);
    };
  }, [compressed]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      let photoUrl: string | null = null;
      if (compressed) {
        const uploaded = await api.uploads.photo(compressed.blob, compressed.contentType);
        photoUrl = uploaded.photo_url;
      }
      const amountCents = requiresApproval
        ? Math.max(0, Math.round(Number(priceDollars || 0) * 100))
        : 0;
      return api.jobs.createIssue(jobId, {
        title,
        description,
        photo_url: photoUrl,
        amount_cents: Number.isFinite(amountCents) ? amountCents : 0,
        requires_approval: requiresApproval,
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['job', jobId], updated);
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      setTitle('');
      setDescription('');
      setPriceDollars('150');
      setRequiresApproval(true);
      setCompressed(null);
      setError(null);
      onClose();
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Failed to send issue request');
    },
  });

  if (!open) return null;

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setCompressing(true);
    try {
      const next = await compressIssuePhoto(file);
      setCompressed((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image');
    } finally {
      setCompressing(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    submitMutation.mutate();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl sm:p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Raise Issue / Add-On</h2>
            <p className="text-xs text-slate-500">
              Send photo proof & price to the customer for 1-tap approval
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="touch-target flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Quick-tap issue chips */}
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Quick Pick
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_ISSUE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setTitle(chip)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                    title === chip
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {/* Photo upload */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Photo Proof (Auto-Compressed)
            </label>
            {compressed ? (
              <div className="relative mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
                <img
                  src={compressed.previewUrl}
                  alt="Issue preview"
                  className="max-h-48 w-full object-contain"
                />
                <div className="flex items-center justify-between bg-slate-900/90 px-3 py-2 text-xs text-slate-200">
                  <span>
                    {(compressed.originalBytes / 1024).toFixed(0)} KB →{' '}
                    <strong className="text-emerald-400">
                      {(compressed.compressedBytes / 1024).toFixed(0)} KB
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(compressed.previewUrl);
                      setCompressed(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-2.5 py-1 font-semibold text-red-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </div>
            ) : (
              <label className="touch-target mt-1.5 flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm font-semibold text-slate-700 hover:border-amber-500 hover:bg-amber-50/40">
                {compressing ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin text-amber-600" />
                    Compressing photo...
                  </>
                ) : (
                  <>
                    <Camera className="h-5 w-5 text-amber-600" />
                    Tap to Snap or Choose Photo
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Issue Title *
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Front-right rim curb rash"
              className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3.5 text-base focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Details for Customer *
            </label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Noticed deep scuffing on the front-right wheel edge. We can sand, fill, and refinish it while the car is in the bay."
              className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
                className="h-5 w-5 rounded border-slate-300 text-amber-500 focus:ring-amber-500"
              />
              Needs Paid Approval
            </label>

            {requiresApproval && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Add ({currency}):</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={priceDollars}
                  onChange={(e) => setPriceDollars(e.target.value)}
                  className="touch-target w-28 rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-semibold focus:border-amber-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="touch-target flex-1 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitMutation.isPending || compressing}
              className="touch-target flex-1 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {submitMutation.isPending ? 'Sending...' : 'Send to Customer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
