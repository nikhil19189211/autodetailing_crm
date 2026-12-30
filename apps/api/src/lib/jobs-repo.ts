import type {
  InvoiceLineItem,
  InvoiceSummary,
  IssueRequestItem,
  JobDetail,
  JobEventItem,
  JobSummary,
  PaymentStatus,
  PipelineStatus,
} from '@crm/shared';

interface JobSummaryRow {
  id: string;
  public_token: string;
  review_token: string;
  pipeline_status: PipelineStatus;
  bay_stage: string;
  service_name: string;
  base_price_cents: number;
  estimated_ready_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
  contact_id: string;
  contact_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  asset_id: string | null;
  asset_label: string | null;
  plate_or_ref: string | null;
  pending_issue_count: number;
  invoice_total_cents: number | null;
  payment_status: PaymentStatus | null;
}

interface JobExtraRow {
  notes: string | null;
  asset_attributes: string | null;
}

interface InvoiceRow {
  id: string;
  invoice_number: string;
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  payment_status: PaymentStatus;
  paid_at: string | null;
  sent_at: string | null;
}

export function mapJobSummary(row: JobSummaryRow): JobSummary {
  return {
    id: row.id,
    public_token: row.public_token,
    review_token: row.review_token,
    pipeline_status: row.pipeline_status,
    bay_stage: row.bay_stage,
    service_name: row.service_name,
    base_price_cents: row.base_price_cents,
    estimated_ready_at: row.estimated_ready_at,
    delivered_at: row.delivered_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    contact_id: row.contact_id,
    contact_name: row.contact_name,
    contact_email: row.contact_email,
    contact_phone: row.contact_phone,
    asset_id: row.asset_id,
    asset_label: row.asset_label ?? 'Vehicle',
    plate_or_ref: row.plate_or_ref,
    pending_issue_count: Number(row.pending_issue_count ?? 0),
    invoice_total_cents: Number(row.invoice_total_cents ?? row.base_price_cents),
    payment_status: row.payment_status ?? 'unpaid',
  };
}

export async function listBusinessJobs(
  db: D1Database,
  businessId: string,
  opts: { status?: string; q?: string },
): Promise<JobSummary[]> {
  const filters: string[] = ['j.business_id = ?'];
  const params: unknown[] = [businessId];

  if (opts.status && opts.status !== 'all') {
    filters.push('j.pipeline_status = ?');
    params.push(opts.status);
  }

  if (opts.q?.trim()) {
    const like = `%${opts.q.trim()}%`;
    filters.push(
      '(c.name LIKE ? OR a.label LIKE ? OR a.plate_or_ref LIKE ? OR j.service_name LIKE ?)',
    );
    params.push(like, like, like, like);
  }

  const sql = `
    SELECT
      j.id,
      j.public_token,
      j.review_token,
      j.pipeline_status,
      j.bay_stage,
      j.service_name,
      j.base_price_cents,
      j.estimated_ready_at,
      j.delivered_at,
      j.created_at,
      j.updated_at,
      c.id AS contact_id,
      c.name AS contact_name,
      c.email AS contact_email,
      c.phone_e164 AS contact_phone,
      a.id AS asset_id,
      a.label AS asset_label,
      a.plate_or_ref,
      (SELECT COUNT(*) FROM issue_requests ir WHERE ir.job_id = j.id AND ir.status = 'pending') AS pending_issue_count,
      inv.total_cents AS invoice_total_cents,
      inv.payment_status
    FROM jobs j
    INNER JOIN contacts c ON c.id = j.contact_id
    LEFT JOIN assets a ON a.id = j.asset_id
    LEFT JOIN invoices inv ON inv.job_id = j.id
    WHERE ${filters.join(' AND ')}
    ORDER BY j.updated_at DESC
    LIMIT 100
  `;

  const res = await db.prepare(sql).bind(...params).all<JobSummaryRow>();
  return res.results.map(mapJobSummary);
}

export async function getJobDetailById(
  db: D1Database,
  businessId: string,
  jobId: string,
): Promise<JobDetail | null> {
  const row = await db
    .prepare(
      `SELECT
        j.id,
        j.public_token,
        j.review_token,
        j.pipeline_status,
        j.bay_stage,
        j.service_name,
        j.base_price_cents,
        j.estimated_ready_at,
        j.delivered_at,
        j.created_at,
        j.updated_at,
        j.notes,
        c.id AS contact_id,
        c.name AS contact_name,
        c.email AS contact_email,
        c.phone_e164 AS contact_phone,
        a.id AS asset_id,
        a.label AS asset_label,
        a.plate_or_ref,
        a.attributes AS asset_attributes,
        (SELECT COUNT(*) FROM issue_requests ir WHERE ir.job_id = j.id AND ir.status = 'pending') AS pending_issue_count,
        inv.total_cents AS invoice_total_cents,
        inv.payment_status
      FROM jobs j
      INNER JOIN contacts c ON c.id = j.contact_id
      LEFT JOIN assets a ON a.id = j.asset_id
      LEFT JOIN invoices inv ON inv.job_id = j.id
      WHERE j.id = ? AND j.business_id = ?
      LIMIT 1`,
    )
    .bind(jobId, businessId)
    .first<JobSummaryRow & JobExtraRow>();

  if (!row) return null;

  const [eventsRes, issuesRes, invoiceRow] = await Promise.all([
    db
      .prepare(
        `SELECT id, event_type, title, detail, visible_to_customer, created_at
         FROM job_events WHERE job_id = ? ORDER BY created_at DESC, rowid DESC`,
      )
      .bind(jobId)
      .all<Omit<JobEventItem, 'visible_to_customer'> & { visible_to_customer: number }>(),
    db
      .prepare(
        `SELECT id, title, description, photo_url, amount_cents, requires_approval, status, customer_note, decided_at, created_at
         FROM issue_requests WHERE job_id = ? ORDER BY created_at DESC, rowid DESC`,
      )
      .bind(jobId)
      .all<Omit<IssueRequestItem, 'requires_approval'> & { requires_approval: number }>(),
    db
      .prepare(
        `SELECT id, invoice_number, subtotal_cents, discount_cents, tax_cents, total_cents, payment_status, paid_at, sent_at
         FROM invoices WHERE job_id = ? LIMIT 1`,
      )
      .bind(jobId)
      .first<InvoiceRow>(),
  ]);

  let invoice: InvoiceSummary | null = null;
  if (invoiceRow) {
    const itemsRes = await db
      .prepare(
        `SELECT id, source_issue_id, description, amount_cents, sort_order
         FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC`,
      )
      .bind(invoiceRow.id)
      .all<InvoiceLineItem>();
    invoice = { ...invoiceRow, items: itemsRes.results };
  }

  let assetAttributes: Record<string, unknown> = {};
  if (row.asset_attributes) {
    try {
      assetAttributes = JSON.parse(row.asset_attributes) as Record<string, unknown>;
    } catch {
      assetAttributes = {};
    }
  }

  return {
    job: mapJobSummary(row),
    notes: row.notes,
    asset_attributes: assetAttributes,
    events: eventsRes.results.map((e) => ({
      ...e,
      visible_to_customer: Boolean(e.visible_to_customer),
    })),
    issues: issuesRes.results.map((i) => ({
      ...i,
      requires_approval: Boolean(i.requires_approval),
    })),
    invoice,
  };
}
