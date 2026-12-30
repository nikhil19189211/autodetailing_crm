import { useState } from 'react';
import { Check, Copy, ExternalLink, MessageCircle, MessageSquare, X } from 'lucide-react';
import type { JobSummary } from '@crm/shared';
import { buildSmsDeepLink, buildTrackerUrl, buildWhatsAppDeepLink } from '../lib/api';

interface SendTrackerSheetProps {
  job: JobSummary | null;
  shopName: string;
  onClose: () => void;
  onOpenPreview: (publicToken: string) => void;
}

export function SendTrackerSheet({
  job,
  shopName,
  onClose,
  onOpenPreview,
}: SendTrackerSheetProps) {
  const [copied, setCopied] = useState(false);
  if (!job) return null;

  const trackerUrl = buildTrackerUrl(job.public_token);
  const message = `Hi ${job.contact_name}, track live progress on your ${job.asset_label} at ${shopName} here: ${trackerUrl}`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(trackerUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
      <div className="w-full rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl sm:p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Send Live Car Tracker</h3>
            <p className="text-xs text-slate-500">
              {job.asset_label} • {job.contact_name}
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

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="break-all font-mono text-xs text-slate-700">{trackerUrl}</p>
        </div>

        <div className="mt-4 space-y-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Tracker Link Copied' : 'Copy Tracker Link'}
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <a
              href={buildSmsDeepLink(job.contact_phone, message)}
              className="touch-target flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <MessageSquare className="h-4 w-4 text-blue-600" />
              Send SMS ($0)
            </a>
            <a
              href={buildWhatsAppDeepLink(job.contact_phone, message)}
              target="_blank"
              rel="noreferrer"
              className="touch-target flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <MessageCircle className="h-4 w-4 text-emerald-600" />
              WhatsApp ($0)
            </a>
          </div>

          <button
            type="button"
            onClick={() => onOpenPreview(job.public_token)}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-sm font-semibold text-amber-900 hover:bg-amber-100"
          >
            <ExternalLink className="h-4 w-4" />
            Preview Customer Tracker Page
          </button>
        </div>
      </div>
    </div>
  );
}
