import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Mail, Plus, Receipt, Save, Trash2 } from 'lucide-react';
import type { InvoiceSummary, PaymentStatus } from '@crm/shared';
import { api, formatMoney } from '../lib/api';

interface InvoiceEditorProps {
  jobId: string;
  invoice: InvoiceSummary;
  currency: string;
  customerEmail: string | null;
}

interface EditableItem {
  source_issue_id?: string | null;
  description: string;
  dollars: string;
}

export function InvoiceEditor({ jobId, invoice, currency, customerEmail }: InvoiceEditorProps) {
  const queryClient = useQueryClient();
  const [items, setItems] = useState<EditableItem[]>([]);
  const [discountDollars, setDiscountDollars] = useState('0');
  const [taxDollars, setTaxDollars] = useState('0');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('unpaid');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(
      invoice.items.map((item) => ({
        source_issue_id: item.source_issue_id,
        description: item.description,
        dollars: (item.amount_cents / 100).toFixed(2).replace(/\.00$/, ''),
      })),
    );
    setDiscountDollars((invoice.discount_cents / 100).toFixed(2).replace(/\.00$/, ''));
    setTaxDollars((invoice.tax_cents / 100).toFixed(2).replace(/\.00$/, ''));
    setPaymentStatus(invoice.payment_status);
  }, [invoice]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const cleaned = items.map((item) => ({
        source_issue_id: item.source_issue_id ?? null,
        description: item.description.trim(),
        amount_cents: Math.max(0, Math.round(Number(item.dollars || 0) * 100)),
      }));
      if (cleaned.some((item) => !item.description)) {
        throw new Error('Every line item needs a description.');
      }
      return api.jobs.updateInvoice(jobId, {
        items: cleaned,
        discount_cents: Math.max(0, Math.round(Number(discountDollars || 0) * 100)),
        tax_cents: Math.max(0, Math.round(Number(taxDollars || 0) * 100)),
        payment_status: paymentStatus,
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['job', jobId], updated);
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      setError(null);
      setNotice('Bill saved & synced across devices.');
      window.setTimeout(() => setNotice(null), 3000);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Failed to save bill');
    },
  });

  const sendMutation = useMutation({
    mutationFn: () => api.jobs.sendInvoice(jobId),
    onSuccess: (updated) => {
      queryClient.setQueryData(['job', jobId], updated);
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      setError(null);
      setNotice('Receipt emailed to customer.');
      window.setTimeout(() => setNotice(null), 3000);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Failed to email receipt');
    },
  });

  const subtotalCents = items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(Number(item.dollars || 0) * 100)),
    0,
  );
  const discountCents = Math.max(0, Math.round(Number(discountDollars || 0) * 100));
  const taxCents = Math.max(0, Math.round(Number(taxDollars || 0) * 100));
  const liveTotalCents = Math.max(0, subtotalCents - discountCents + taxCents);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Receipt className="h-4 w-4 text-slate-600" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Bill / Invoice ({invoice.invoice_number})
          </h3>
        </div>
        <select
          value={paymentStatus}
          onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
          className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:outline-none"
        >
          <option value="unpaid">Unpaid</option>
          <option value="paid_cash">Paid — Cash</option>
          <option value="paid_card">Paid — Card</option>
          <option value="paid_transfer">Paid — Transfer</option>
        </select>
      </div>

      {error && (
        <div className="mt-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
          {notice}
        </div>
      )}

      <div className="mt-3 space-y-2">
        {items.map((item, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <input
              value={item.description}
              onChange={(e) =>
                setItems((prev) =>
                  prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row)),
                )
              }
              placeholder="Line item description"
              className="touch-target min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-sm focus:border-amber-500 focus:outline-none"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={item.dollars}
              onChange={(e) =>
                setItems((prev) =>
                  prev.map((row, i) => (i === idx ? { ...row, dollars: e.target.value } : row)),
                )
              }
              className="touch-target w-24 rounded-xl border border-slate-300 px-2.5 text-right font-mono text-sm font-semibold focus:border-amber-500 focus:outline-none"
            />
            {items.length > 1 && (
              <button
                type="button"
                onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                className="touch-target flex items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                aria-label="Remove item"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}

        <button
          type="button"
          onClick={() => setItems((prev) => [...prev, { description: '', dollars: '0' }])}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50"
        >
          <Plus className="h-3.5 w-3.5" /> Add Line Item
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
        <div>
          <label className="block text-[11px] font-semibold text-slate-500">
            Discount ({currency})
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            value={discountDollars}
            onChange={(e) => setDiscountDollars(e.target.value)}
            className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3 font-mono text-sm focus:border-amber-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500">
            Tax ({currency})
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            value={taxDollars}
            onChange={(e) => setTaxDollars(e.target.value)}
            className="touch-target mt-1 w-full rounded-xl border border-slate-300 px-3 font-mono text-sm focus:border-amber-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
        <span className="text-sm font-bold text-slate-900">Total</span>
        <span className="font-mono text-lg font-bold text-slate-900">
          {formatMoney(liveTotalCents, currency)}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
          className="touch-target inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          <Save className="h-4 w-4 text-amber-400" />
          {saveMutation.isPending ? 'Saving...' : 'Save Bill'}
        </button>

        <button
          type="button"
          disabled={!customerEmail || sendMutation.isPending}
          onClick={() => sendMutation.mutate()}
          title={customerEmail ? 'Email receipt to customer' : 'Add customer email first'}
          className="touch-target inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          <Mail className="h-4 w-4 text-blue-600" />
          {sendMutation.isPending ? 'Sending...' : 'Email Bill'}
        </button>
      </div>
    </section>
  );
}
