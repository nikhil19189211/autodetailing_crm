import { Hono } from 'hono';
import type {
  CreateIssueInput,
  CreateJobInput,
  PaymentStatus,
  PipelineStatus,
  UpdateInvoiceInput,
  UpdateStageInput,
} from '@crm/shared';
import { broadcastSyncEvent } from '../durable/ShopSyncRoom';
import { cancelPendingLeadFollowups, enqueueJobAutomations } from '../lib/automations';
import { generateToken } from '../lib/crypto';
import { isValidEmail, resolvePublicAppOrigin } from '../lib/http';
import { calculateInvoiceTotals, formatCents } from '../lib/invoice-calc';
import { getJobDetailById, listBusinessJobs } from '../lib/jobs-repo';
import { escapeHtml, sendTransactionalEmail } from '../lib/notifications';
import { requireAuth } from '../middleware/auth';
import type { AppVariables, Env } from '../types';

const VALID_PAYMENT_STATUSES = new Set<PaymentStatus>([
  'unpaid',
  'paid_cash',
  'paid_card',
  'paid_transfer',
]);

function isSafePhotoUrl(url: string, env: Env): boolean {
  if (/^\/api\/public\/media\/med_[A-Za-z0-9_-]{8,48}$/.test(url)) {
    return true;
  }
  if (env.SUPABASE_URL) {
    const allowedPrefix = `${env.SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/public/`;
    return url.startsWith(allowedPrefix);
  }
  return false;
}

const VALID_PIPELINE_STATUSES = new Set<PipelineStatus>([
  'new_lead',
  'booked',
  'in_bay',
  'ready',
  'delivered',
  'lost',
]);

function normalizePhone(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d+]/g, '');
  return cleaned.length >= 7 ? cleaned : null;
}

export const jobRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

jobRoutes.use('*', requireAuth);

jobRoutes.get('/', async (c) => {
  const { business } = c.get('auth');
  const status = c.req.query('status');
  const q = c.req.query('q');
  const jobs = await listBusinessJobs(c.env.DB, business.id, { status, q });
  return c.json({ jobs }, 200);
});

jobRoutes.post('/', async (c) => {
  const { business } = c.get('auth');
  let body: Partial<CreateJobInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const contactName = typeof body.contact_name === 'string' ? body.contact_name.trim() : '';
  const contactEmail =
    typeof body.contact_email === 'string' ? body.contact_email.trim().toLowerCase() : null;
  const contactPhone = normalizePhone(
    typeof body.contact_phone === 'string' ? body.contact_phone : undefined,
  );
  const vehicleLabel = typeof body.vehicle_label === 'string' ? body.vehicle_label.trim() : '';
  const plateOrRef =
    typeof body.plate_or_ref === 'string' ? body.plate_or_ref.trim().toUpperCase() || null : null;
  const serviceName = typeof body.service_name === 'string' ? body.service_name.trim() : '';
  const basePriceCents = Number.isFinite(body.base_price_cents)
    ? Math.max(0, Math.round(Number(body.base_price_cents)))
    : 0;
  const pipelineStatus: PipelineStatus =
    body.pipeline_status && VALID_PIPELINE_STATUSES.has(body.pipeline_status)
      ? body.pipeline_status
      : 'in_bay';
  const validStageKeys = new Set(business.niche_config.bay_stages.map((s) => s.key));
  const defaultStage = business.niche_config.bay_stages[0]?.key ?? 'dropped_off';
  const requestedStage = typeof body.bay_stage === 'string' ? body.bay_stage.trim() : '';
  if (requestedStage && validStageKeys.size > 0 && !validStageKeys.has(requestedStage)) {
    return c.json({ error: 'Invalid bay_stage' }, 400);
  }
  const bayStage = requestedStage || defaultStage;
  const estimatedReadyAt =
    typeof body.estimated_ready_at === 'string' && body.estimated_ready_at.trim()
      ? body.estimated_ready_at.trim().slice(0, 64)
      : null;
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) || null : null;

  if (!contactName || contactName.length > 120) {
    return c.json({ error: 'Customer name is required' }, 400);
  }
  if (contactEmail && !isValidEmail(contactEmail)) {
    return c.json({ error: 'Invalid customer email address' }, 400);
  }
  if (!vehicleLabel || vehicleLabel.length > 120) {
    return c.json({ error: 'Vehicle label is required' }, 400);
  }
  if (!serviceName || serviceName.length > 160) {
    return c.json({ error: 'Service name is required' }, 400);
  }

  // Reuse existing contact if email matches within this business.
  let contactId: string | null = null;
  const statements: D1PreparedStatement[] = [];
  if (contactEmail) {
    const existing = await c.env.DB.prepare(
      `SELECT id FROM contacts WHERE business_id = ? AND email = ? LIMIT 1`,
    )
      .bind(business.id, contactEmail)
      .first<{ id: string }>();
    if (existing) {
      contactId = existing.id;
      if (contactPhone) {
        statements.push(
          c.env.DB.prepare(
            `UPDATE contacts SET name = ?, phone_e164 = COALESCE(?, phone_e164) WHERE id = ?`,
          ).bind(contactName, contactPhone, contactId),
        );
      }
    }
  }

  if (!contactId) {
    contactId = `cnt_${generateToken(10)}`;
    const unsubToken = `unsub_${generateToken(18)}`;
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO contacts (id, business_id, name, email, phone_e164, email_opt_in, unsubscribe_token)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      ).bind(contactId, business.id, contactName, contactEmail || null, contactPhone, unsubToken),
    );
  }

  const assetId = `ast_${generateToken(10)}`;
  const jobId = `job_${generateToken(10)}`;
  const publicToken = `trk_${generateToken(18)}`;
  const reviewToken = `rev_${generateToken(18)}`;
  const eventId = `evt_${generateToken(10)}`;
  const invoiceId = `inv_${generateToken(10)}`;
  const invoiceItemId = `ivi_${generateToken(10)}`;
  const invoiceNumber = `INV-${new Date().getUTCFullYear()}-${generateToken(3).toUpperCase()}`;
  const stageLabel =
    business.niche_config.bay_stages.find((s) => s.key === bayStage)?.label ?? bayStage;

  statements.push(
    c.env.DB.prepare(
      `INSERT INTO assets (id, business_id, contact_id, label, plate_or_ref) VALUES (?, ?, ?, ?, ?)`,
    ).bind(assetId, business.id, contactId, vehicleLabel, plateOrRef),
    c.env.DB.prepare(
      `INSERT INTO jobs (id, business_id, contact_id, asset_id, public_token, review_token, pipeline_status, bay_stage, service_name, base_price_cents, estimated_ready_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      jobId,
      business.id,
      contactId,
      assetId,
      publicToken,
      reviewToken,
      pipelineStatus,
      bayStage,
      serviceName,
      basePriceCents,
      estimatedReadyAt,
      notes,
    ),
    c.env.DB.prepare(
      `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
       VALUES (?, ?, 'stage_change', ?, ?, 1)`,
    ).bind(eventId, jobId, stageLabel, `${serviceName} checked in.`),
    c.env.DB.prepare(
      `INSERT INTO invoices (id, job_id, business_id, invoice_number, subtotal_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(invoiceId, jobId, business.id, invoiceNumber, basePriceCents, basePriceCents),
    c.env.DB.prepare(
      `INSERT INTO invoice_items (id, invoice_id, description, amount_cents, sort_order)
       VALUES (?, ?, ?, ?, 0)`,
    ).bind(invoiceItemId, invoiceId, serviceName, basePriceCents),
  );

  await c.env.DB.batch(statements);

  await broadcastSyncEvent(c.env, business.id, {
    type: 'job_created',
    job_id: jobId,
    public_token: publicToken,
  });

  const detail = await getJobDetailById(c.env.DB, business.id, jobId);
  return c.json(detail, 201);
});

jobRoutes.get('/:id', async (c) => {
  const { business } = c.get('auth');
  const jobId = c.req.param('id');
  const detail = await getJobDetailById(c.env.DB, business.id, jobId);
  if (!detail) {
    return c.json({ error: 'Job not found' }, 404);
  }
  return c.json(detail, 200);
});

jobRoutes.patch('/:id/stage', async (c) => {
  const { business } = c.get('auth');
  const jobId = c.req.param('id');

  let body: UpdateStageInput;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT j.id, j.contact_id, j.public_token, j.pipeline_status, j.bay_stage, j.delivered_at,
            c.name AS contact_name, c.email AS contact_email, c.unsubscribed,
            a.label AS vehicle_label
     FROM jobs j
     INNER JOIN contacts c ON c.id = j.contact_id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE j.id = ? AND j.business_id = ? LIMIT 1`,
  )
    .bind(jobId, business.id)
    .first<{
      id: string;
      contact_id: string;
      public_token: string;
      pipeline_status: PipelineStatus;
      bay_stage: string;
      delivered_at: string | null;
      contact_name: string;
      contact_email: string | null;
      unsubscribed: number;
      vehicle_label: string | null;
    }>();

  if (!existing) {
    return c.json({ error: 'Job not found' }, 404);
  }

  let nextPipeline: PipelineStatus = existing.pipeline_status;
  if (body.pipeline_status) {
    if (!VALID_PIPELINE_STATUSES.has(body.pipeline_status)) {
      return c.json({ error: 'Invalid pipeline_status' }, 400);
    }
    nextPipeline = body.pipeline_status;
  }

  const validStageKeys = new Set(business.niche_config.bay_stages.map((s) => s.key));
  const requestedBayStage = typeof body.bay_stage === 'string' ? body.bay_stage.trim() : '';
  if (requestedBayStage && validStageKeys.size > 0 && !validStageKeys.has(requestedBayStage)) {
    return c.json({ error: 'Invalid bay_stage' }, 400);
  }
  const nextBayStage = requestedBayStage || existing.bay_stage;

  // Keep pipeline_status aligned when bay_stage moves to ready_for_pickup or delivered.
  if (!body.pipeline_status) {
    if (nextBayStage === 'ready_for_pickup') nextPipeline = 'ready';
    else if (nextBayStage === 'delivered') nextPipeline = 'delivered';
    else if (existing.pipeline_status === 'booked' || existing.pipeline_status === 'new_lead') {
      nextPipeline = 'in_bay';
    }
  }

  const deliveredAt =
    nextPipeline === 'delivered' && !existing.delivered_at
      ? new Date().toISOString().slice(0, 19).replace('T', ' ')
      : existing.delivered_at;

  const stageLabel =
    business.niche_config.bay_stages.find((s) => s.key === nextBayStage)?.label ?? nextBayStage;
  const eventNote = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;
  const safeEta =
    typeof body.estimated_ready_at === 'string' && body.estimated_ready_at.trim()
      ? body.estimated_ready_at.trim().slice(0, 64)
      : null;

  const updates: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE jobs
       SET pipeline_status = ?,
           bay_stage = ?,
           estimated_ready_at = COALESCE(?, estimated_ready_at),
           delivered_at = ?,
           updated_at = datetime('now')
       WHERE id = ? AND business_id = ?`,
    ).bind(
      nextPipeline,
      nextBayStage,
      safeEta,
      deliveredAt,
      jobId,
      business.id,
    ),
  ];

  if (nextBayStage !== existing.bay_stage || nextPipeline !== existing.pipeline_status || eventNote) {
    updates.push(
      c.env.DB.prepare(
        `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
         VALUES (?, ?, 'stage_change', ?, ?, 1)`,
      ).bind(
        `evt_${generateToken(10)}`,
        jobId,
        stageLabel,
        eventNote ?? `Status updated to ${stageLabel}.`,
      ),
    );
  }

  await c.env.DB.batch(updates);

  // Stop pending lead follow-ups as soon as the lead progresses.
  if (existing.pipeline_status === 'new_lead' && nextPipeline !== 'new_lead') {
    await cancelPendingLeadFollowups(c.env.DB, jobId);
  }

  // Send transactional live-tracker email when configured on the stage.
  const stageCfg = business.niche_config.bay_stages.find((s) => s.key === nextBayStage);
  if (
    stageCfg?.notify_email &&
    nextBayStage !== existing.bay_stage &&
    existing.contact_email &&
    !existing.unsubscribed
  ) {
    const appOrigin = resolvePublicAppOrigin(c.env, c.req.url);
    const trackerUrl = `${appOrigin}/t/${encodeURIComponent(existing.public_token)}`;
    const safeTrackerHref = escapeHtml(trackerUrl);
    const vehicle = existing.vehicle_label ?? 'your vehicle';
    await sendTransactionalEmail(c.env, {
      to: existing.contact_email,
      subject: `${stageLabel}: ${vehicle} — ${business.name}`,
      text: `Hi ${existing.contact_name}, your ${vehicle} status is now "${stageLabel}". Track live progress anytime: ${trackerUrl}`,
      html: `<p>Hi ${escapeHtml(existing.contact_name)},</p><p>Your <strong>${escapeHtml(vehicle)}</strong> status is now <strong>${escapeHtml(stageLabel)}</strong>.</p><p><a href="${safeTrackerHref}">View Live Car Tracker</a></p>`,
    });
  }

  // Enqueue compliant daytime review reminders (+2h, +72h) & 180-day reactivation on first delivery.
  if (!existing.delivered_at && nextPipeline === 'delivered') {
    const delays = business.niche_config.review_delays_hours ?? [2, 72];
    const reactDays = business.niche_config.reactivation_days ?? 180;
    await enqueueJobAutomations(c.env.DB, {
      businessId: business.id,
      jobId,
      contactId: existing.contact_id,
      timezone: business.timezone,
      startHour: business.niche_config.quiet_hours?.start_hour ?? 9,
      endHour: business.niche_config.quiet_hours?.end_hour ?? 19,
      items: [
        { workflowType: 'review_1', delayHours: delays[0] ?? 2 },
        { workflowType: 'review_2', delayHours: delays[1] ?? 72 },
        { workflowType: 'reactivation_180d', delayHours: reactDays * 24 },
      ],
    });
  }

  await broadcastSyncEvent(c.env, business.id, {
    type: 'job_updated',
    job_id: jobId,
    public_token: existing.public_token,
  });

  const detail = await getJobDetailById(c.env.DB, business.id, jobId);
  return c.json(detail, 200);
});

jobRoutes.post('/:id/issues', async (c) => {
  const { business } = c.get('auth');
  const jobId = c.req.param('id');

  let body: Partial<CreateIssueInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const photoUrl = typeof body.photo_url === 'string' ? body.photo_url.trim() || null : null;
  const requiresApproval = body.requires_approval !== false;
  const amountCents =
    requiresApproval && Number.isFinite(body.amount_cents)
      ? Math.max(0, Math.round(Number(body.amount_cents)))
      : 0;

  if (!title || title.length > 140) {
    return c.json({ error: 'Issue title is required (max 140 chars)' }, 400);
  }
  if (!description || description.length > 1000) {
    return c.json({ error: 'Issue description is required' }, 400);
  }
  if (photoUrl && !isSafePhotoUrl(photoUrl, c.env)) {
    return c.json({ error: 'Invalid photo URL' }, 400);
  }

  const jobRow = await c.env.DB.prepare(
    `SELECT j.id, j.public_token, a.label AS vehicle_label, c.name AS contact_name, c.email AS contact_email, c.unsubscribed
     FROM jobs j
     INNER JOIN contacts c ON c.id = j.contact_id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE j.id = ? AND j.business_id = ? LIMIT 1`,
  )
    .bind(jobId, business.id)
    .first<{
      id: string;
      public_token: string;
      vehicle_label: string | null;
      contact_name: string;
      contact_email: string | null;
      unsubscribed: number;
    }>();

  if (!jobRow) {
    return c.json({ error: 'Job not found' }, 404);
  }

  const issueId = `iss_${generateToken(10)}`;
  const status = requiresApproval ? 'pending' : 'approved';
  const priceText = amountCents > 0 ? ` (${formatCents(amountCents, business.currency)})` : '';

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO issue_requests (id, job_id, title, description, photo_url, amount_cents, requires_approval, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      issueId,
      jobId,
      title,
      description,
      photoUrl,
      amountCents,
      requiresApproval ? 1 : 0,
      status,
    ),
    c.env.DB.prepare(
      `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
       VALUES (?, ?, 'issue_created', ?, ?, 1)`,
    ).bind(
      `evt_${generateToken(10)}`,
      jobId,
      `${requiresApproval ? 'Approval Needed' : 'Shop Note'}: ${title}`,
      `${description}${priceText}`,
    ),
    c.env.DB.prepare(`UPDATE jobs SET updated_at = datetime('now') WHERE id = ?`).bind(jobId),
  ]);

  if (jobRow.contact_email && !jobRow.unsubscribed) {
    const appOrigin = resolvePublicAppOrigin(c.env, c.req.url);
    const trackerLink = `${appOrigin}/t/${encodeURIComponent(jobRow.public_token)}`;
    const safeVehicle = escapeHtml(jobRow.vehicle_label ?? 'your vehicle');
    const safeTitle = escapeHtml(title);
    const safeDesc = escapeHtml(description);
    await sendTransactionalEmail(c.env, {
      to: jobRow.contact_email,
      subject: `Quick question on your ${jobRow.vehicle_label ?? 'vehicle'} — ${business.name}`,
      text: `Hi ${jobRow.contact_name}, our technician noticed something on ${jobRow.vehicle_label ?? 'your vehicle'}: ${title}${priceText}. ${description}. Review photo & approve/decline here: ${trackerLink}`,
      html: `<p>Hi ${escapeHtml(jobRow.contact_name)},</p><p>Our technician flagged an update on <strong>${safeVehicle}</strong>:</p><p><strong>${safeTitle}${escapeHtml(priceText)}</strong><br/>${safeDesc}</p><p><a href="${escapeHtml(trackerLink)}">View Photo &amp; Respond on Live Tracker</a></p>`,
    });
  }

  await broadcastSyncEvent(c.env, business.id, {
    type: 'issue_created',
    job_id: jobId,
    public_token: jobRow.public_token,
  });

  const detail = await getJobDetailById(c.env.DB, business.id, jobId);
  return c.json(detail, 201);
});

jobRoutes.put('/:id/invoice', async (c) => {
  const { business } = c.get('auth');
  const jobId = c.req.param('id');

  let body: Partial<UpdateInvoiceInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 40) {
    return c.json({ error: 'Invoice must include between 1 and 40 line items' }, 400);
  }

  const paymentStatus: PaymentStatus =
    body.payment_status && VALID_PAYMENT_STATUSES.has(body.payment_status)
      ? body.payment_status
      : 'unpaid';

  const cleanItems = body.items.map((item, idx) => ({
    description: typeof item.description === 'string' ? item.description.trim() : '',
    amount_cents: Number.isFinite(item.amount_cents)
      ? Math.max(0, Math.round(Number(item.amount_cents)))
      : 0,
    source_issue_id: typeof item.source_issue_id === 'string' ? item.source_issue_id : null,
    sort_order: idx,
  }));

  if (cleanItems.some((i) => !i.description || i.description.length > 160)) {
    return c.json({ error: 'Each line item requires a description (max 160 chars)' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT j.public_token, inv.id AS invoice_id, inv.paid_at
     FROM jobs j
     INNER JOIN invoices inv ON inv.job_id = j.id
     WHERE j.id = ? AND j.business_id = ? LIMIT 1`,
  )
    .bind(jobId, business.id)
    .first<{ public_token: string; invoice_id: string; paid_at: string | null }>();

  if (!existing) {
    return c.json({ error: 'Invoice not found for job' }, 404);
  }

  // Ensure any referenced source_issue_id actually belongs to this job.
  const referencedIssueIds = cleanItems
    .map((i) => i.source_issue_id)
    .filter((id): id is string => Boolean(id));
  if (referencedIssueIds.length > 0) {
    const jobIssues = await c.env.DB.prepare(
      `SELECT id FROM issue_requests WHERE job_id = ?`,
    )
      .bind(jobId)
      .all<{ id: string }>();
    const validIssueSet = new Set(jobIssues.results.map((r) => r.id));
    if (referencedIssueIds.some((id) => !validIssueSet.has(id))) {
      return c.json({ error: 'Invalid source_issue_id for this job' }, 400);
    }
  }

  const totals = calculateInvoiceTotals(
    cleanItems,
    Number.isFinite(body.discount_cents) ? Number(body.discount_cents) : 0,
    Number.isFinite(body.tax_cents) ? Number(body.tax_cents) : 0,
  );

  const paidAt =
    paymentStatus === 'unpaid'
      ? null
      : existing.paid_at ?? new Date().toISOString().slice(0, 19).replace('T', ' ');

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(`DELETE FROM invoice_items WHERE invoice_id = ?`).bind(existing.invoice_id),
    ...cleanItems.map((item) =>
      c.env.DB.prepare(
        `INSERT INTO invoice_items (id, invoice_id, source_issue_id, description, amount_cents, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        `ivi_${generateToken(10)}`,
        existing.invoice_id,
        item.source_issue_id,
        item.description,
        item.amount_cents,
        item.sort_order,
      ),
    ),
    c.env.DB.prepare(
      `UPDATE invoices
       SET subtotal_cents = ?, discount_cents = ?, tax_cents = ?, total_cents = ?,
           payment_status = ?, paid_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(
      totals.subtotalCents,
      totals.discountCents,
      totals.taxCents,
      totals.totalCents,
      paymentStatus,
      paidAt,
      existing.invoice_id,
    ),
    c.env.DB.prepare(`UPDATE jobs SET updated_at = datetime('now') WHERE id = ?`).bind(jobId),
  ];

  await c.env.DB.batch(statements);

  await broadcastSyncEvent(c.env, business.id, {
    type: 'invoice_updated',
    job_id: jobId,
    public_token: existing.public_token,
  });

  const detail = await getJobDetailById(c.env.DB, business.id, jobId);
  return c.json(detail, 200);
});

jobRoutes.post('/:id/invoice/send', async (c) => {
  const { business } = c.get('auth');
  const jobId = c.req.param('id');

  const row = await c.env.DB.prepare(
    `SELECT j.public_token, a.label AS vehicle_label, c.name AS contact_name, c.email AS contact_email,
            inv.id AS invoice_id, inv.invoice_number, inv.total_cents, inv.payment_status
     FROM jobs j
     INNER JOIN contacts c ON c.id = j.contact_id
     INNER JOIN invoices inv ON inv.job_id = j.id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE j.id = ? AND j.business_id = ? LIMIT 1`,
  )
    .bind(jobId, business.id)
    .first<{
      public_token: string;
      vehicle_label: string | null;
      contact_name: string;
      contact_email: string | null;
      invoice_id: string;
      invoice_number: string;
      total_cents: number;
      payment_status: PaymentStatus;
    }>();

  if (!row) {
    return c.json({ error: 'Job or invoice not found' }, 404);
  }
  if (!row.contact_email) {
    return c.json({ error: 'Customer does not have an email address on file' }, 400);
  }

  const appOrigin = resolvePublicAppOrigin(c.env, c.req.url);
  const trackerLink = `${appOrigin}/t/${encodeURIComponent(row.public_token)}`;
  const formattedTotal = formatCents(row.total_cents, business.currency);

  const mailRes = await sendTransactionalEmail(c.env, {
    to: row.contact_email,
    subject: `Invoice ${row.invoice_number} (${formattedTotal}) — ${business.name}`,
    text: `Hi ${row.contact_name}, here is your ${business.name} summary for ${row.vehicle_label ?? 'your vehicle'}: Total ${formattedTotal} (${row.payment_status.replace('_', ' ')}). View full itemized receipt & live status here: ${trackerLink}`,
    html: `<p>Hi ${escapeHtml(row.contact_name)},</p><p>Your invoice <strong>${escapeHtml(row.invoice_number)}</strong> for <strong>${escapeHtml(row.vehicle_label ?? 'your vehicle')}</strong> is ready.</p><p>Total: <strong>${escapeHtml(formattedTotal)}</strong> (${escapeHtml(row.payment_status.replace('_', ' '))})</p><p><a href="${escapeHtml(trackerLink)}">View Itemized Receipt</a></p>`,
  });

  if (!mailRes.sent) {
    return c.json({ error: `Email delivery failed: ${mailRes.error ?? 'provider error'}` }, 502);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE invoices SET sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
    ).bind(row.invoice_id),
    c.env.DB.prepare(
      `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
       VALUES (?, ?, 'email_sent', 'Invoice Sent', ?, 1)`,
    ).bind(`evt_${generateToken(10)}`, jobId, `${row.invoice_number} (${formattedTotal}) emailed.`),
  ]);

  await broadcastSyncEvent(c.env, business.id, {
    type: 'invoice_updated',
    job_id: jobId,
    public_token: row.public_token,
  });

  const detail = await getJobDetailById(c.env.DB, business.id, jobId);
  return c.json(detail, 200);
});
