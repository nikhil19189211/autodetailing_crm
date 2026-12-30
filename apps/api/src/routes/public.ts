import { Hono } from 'hono';
import type {
  DecideIssueInput,
  InvoiceLineItem,
  IssueRequestItem,
  JobEventItem,
  PaymentStatus,
  PipelineStatus,
  PublicQuoteInfo,
  PublicTrackerPayload,
  SubmitQuoteInput,
  SubmitQuoteResponse,
  T1Country,
} from '@crm/shared';
import { broadcastSyncEvent } from '../durable/ShopSyncRoom';
import { enqueueJobAutomations } from '../lib/automations';
import { generateToken } from '../lib/crypto';
import { isValidEmail, resolvePublicAppOrigin } from '../lib/http';
import { calculateInvoiceTotals, formatCents } from '../lib/invoice-calc';
import { escapeHtml, sendTelegramAlert, sendTransactionalEmail } from '../lib/notifications';
import { parseNicheConfig, type AppVariables, type Env } from '../types';

const DEFAULT_QUOTE_SERVICES = [
  { name: 'Full Interior & Exterior Detail', starting_price_cents: 34900 },
  { name: '5-Year Ceramic Coating + Correction', starting_price_cents: 149900 },
  { name: 'Paint Protection Film (PPF)', starting_price_cents: 195000 },
  { name: 'Ceramic Window Tint', starting_price_cents: 39900 },
  { name: 'Rim & Paint Spot Correction', starting_price_cents: 24900 },
];

const QUOTE_WINDOW_MS = 60_000;
const MAX_QUOTE_PER_IP = 10;
const quoteRateMap = new Map<string, { count: number; resetAt: number }>();

function checkQuoteRateLimit(ip: string): boolean {
  const now = Date.now();
  if (quoteRateMap.size >= 200) {
    for (const [k, v] of quoteRateMap.entries()) {
      if (v.resetAt <= now) quoteRateMap.delete(k);
    }
  }
  const entry = quoteRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    quoteRateMap.set(ip, { count: 1, resetAt: now + QUOTE_WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_QUOTE_PER_IP) return false;
  entry.count += 1;
  return true;
}

export function resetQuoteRateLimitForTests(): void {
  quoteRateMap.clear();
}

interface PublicJobRow {
  job_id: string;
  public_token: string;
  review_token: string;
  pipeline_status: PipelineStatus;
  bay_stage: string;
  service_name: string;
  estimated_ready_at: string | null;
  delivered_at: string | null;
  vehicle_label: string | null;
  plate_or_ref: string | null;
  shop_name: string;
  shop_phone: string | null;
  shop_email: string | null;
  currency: string;
  timezone: string;
  google_place_id: string | null;
  niche_config: string;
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

export const publicRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

publicRoutes.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

publicRoutes.get('/track/:token', async (c) => {
  const token = c.req.param('token');
  if (!token || token.length < 16 || token.length > 128) {
    return c.json({ error: 'Invalid tracker link' }, 404);
  }

  const row = await c.env.DB.prepare(
    `SELECT
       j.id AS job_id,
       j.public_token,
       j.review_token,
       j.pipeline_status,
       j.bay_stage,
       j.service_name,
       j.estimated_ready_at,
       j.delivered_at,
       a.label AS vehicle_label,
       a.plate_or_ref,
       b.name AS shop_name,
       b.phone AS shop_phone,
       b.email AS shop_email,
       b.currency,
       b.timezone,
       b.google_place_id,
       b.niche_config
     FROM jobs j
     INNER JOIN businesses b ON b.id = j.business_id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE j.public_token = ?
     LIMIT 1`,
  )
    .bind(token)
    .first<PublicJobRow>();

  if (!row) {
    return c.json({ error: 'Car tracker not found' }, 404);
  }

  const nicheConfig = parseNicheConfig(row.niche_config);
  const [eventsRes, issuesRes, invoiceRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, event_type, title, detail, visible_to_customer, created_at
       FROM job_events
       WHERE job_id = ? AND visible_to_customer = 1
       ORDER BY created_at DESC, rowid DESC`,
    )
      .bind(row.job_id)
      .all<Omit<JobEventItem, 'visible_to_customer'> & { visible_to_customer: number }>(),
    c.env.DB.prepare(
      `SELECT id, title, description, photo_url, amount_cents, requires_approval, status, customer_note, decided_at, created_at
       FROM issue_requests WHERE job_id = ? ORDER BY created_at DESC, rowid DESC`,
    )
      .bind(row.job_id)
      .all<Omit<IssueRequestItem, 'requires_approval'> & { requires_approval: number }>(),
    c.env.DB.prepare(
      `SELECT id, invoice_number, subtotal_cents, discount_cents, tax_cents, total_cents, payment_status, paid_at, sent_at
       FROM invoices WHERE job_id = ? LIMIT 1`,
    )
      .bind(row.job_id)
      .first<InvoiceRow>(),
  ]);

  let invoice: PublicTrackerPayload['invoice'] = null;
  if (invoiceRow) {
    const itemsRes = await c.env.DB.prepare(
      `SELECT id, source_issue_id, description, amount_cents, sort_order
       FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC`,
    )
      .bind(invoiceRow.id)
      .all<InvoiceLineItem>();
    invoice = { ...invoiceRow, items: itemsRes.results };
  }

  const appOrigin = resolvePublicAppOrigin(c.env, c.req.url);
  const googleReviewUrl = row.google_place_id
    ? `${appOrigin}/r/${encodeURIComponent(row.review_token)}`
    : null;

  const payload: PublicTrackerPayload = {
    shop: {
      name: row.shop_name,
      phone: row.shop_phone,
      email: row.shop_email,
      currency: row.currency,
      timezone: row.timezone,
      google_review_url: googleReviewUrl,
      bay_stages: nicheConfig.bay_stages,
      aftercare_tips: nicheConfig.aftercare_tips,
    },
    job: {
      public_token: row.public_token,
      pipeline_status: row.pipeline_status,
      bay_stage: row.bay_stage,
      service_name: row.service_name,
      estimated_ready_at: row.estimated_ready_at,
      delivered_at: row.delivered_at,
      vehicle_label: row.vehicle_label ?? 'Your Vehicle',
      plate_or_ref: row.plate_or_ref,
    },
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

  return c.json(payload, 200);
});

publicRoutes.post('/track/:token/issues/:issueId/decide', async (c) => {
  const token = c.req.param('token');
  const issueId = c.req.param('issueId');

  let body: Partial<DecideIssueInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  if (body.decision !== 'approved' && body.decision !== 'declined') {
    return c.json({ error: 'Decision must be approved or declined' }, 400);
  }
  const customerNote =
    typeof body.customer_note === 'string' ? body.customer_note.trim().slice(0, 500) || null : null;

  const row = await c.env.DB.prepare(
    `SELECT
       j.id AS job_id,
       j.business_id,
       j.public_token,
       a.label AS vehicle_label,
       b.currency,
       b.telegram_chat_id,
       ir.id AS issue_id,
       ir.title AS issue_title,
       ir.amount_cents,
       ir.requires_approval,
       ir.status AS issue_status
     FROM jobs j
     INNER JOIN businesses b ON b.id = j.business_id
     INNER JOIN issue_requests ir ON ir.job_id = j.id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE j.public_token = ? AND ir.id = ?
     LIMIT 1`,
  )
    .bind(token, issueId)
    .first<{
      job_id: string;
      business_id: string;
      public_token: string;
      vehicle_label: string | null;
      currency: string;
      telegram_chat_id: string | null;
      issue_id: string;
      issue_title: string;
      amount_cents: number;
      requires_approval: number;
      issue_status: string;
    }>();

  if (!row) {
    return c.json({ error: 'Issue request not found' }, 404);
  }
  if (row.issue_status !== 'pending') {
    return c.json({ error: `Issue already ${row.issue_status}` }, 409);
  }

  // Atomic pending -> decision guard prevents duplicate invoice line items on double-tap.
  const updateRes = await c.env.DB.prepare(
    `UPDATE issue_requests
     SET status = ?, customer_note = ?, decided_at = datetime('now')
     WHERE id = ? AND job_id = ? AND status = 'pending'`,
  )
    .bind(body.decision, customerNote, issueId, row.job_id)
    .run();

  if (updateRes.meta.changes !== 1) {
    return c.json({ error: 'Issue already decided' }, 409);
  }

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
       VALUES (?, ?, 'issue_decided', ?, ?, 1)`,
    ).bind(
      `evt_${generateToken(10)}`,
      row.job_id,
      `Customer ${body.decision}: ${row.issue_title}`,
      customerNote ??
        (body.decision === 'approved' && row.amount_cents > 0
          ? `Added ${formatCents(row.amount_cents, row.currency)} to invoice.`
          : 'Decision recorded.'),
    ),
    c.env.DB.prepare(`UPDATE jobs SET updated_at = datetime('now') WHERE id = ?`).bind(row.job_id),
  ];

  if (body.decision === 'approved' && row.requires_approval && row.amount_cents > 0) {
    const inv = await c.env.DB.prepare(
      `SELECT id, discount_cents, tax_cents FROM invoices WHERE job_id = ? LIMIT 1`,
    )
      .bind(row.job_id)
      .first<{ id: string; discount_cents: number; tax_cents: number }>();

    if (inv) {
      const existingItems = await c.env.DB.prepare(
        `SELECT amount_cents, sort_order FROM invoice_items WHERE invoice_id = ?`,
      )
        .bind(inv.id)
        .all<{ amount_cents: number; sort_order: number }>();

      const nextSort =
        existingItems.results.reduce((max, item) => Math.max(max, item.sort_order), -1) + 1;
      const allItems = [...existingItems.results, { amount_cents: row.amount_cents }];
      const totals = calculateInvoiceTotals(allItems, inv.discount_cents, inv.tax_cents);

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO invoice_items (id, invoice_id, source_issue_id, description, amount_cents, sort_order)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(
          `ivi_${generateToken(10)}`,
          inv.id,
          issueId,
          row.issue_title,
          row.amount_cents,
          nextSort,
        ),
        c.env.DB.prepare(
          `UPDATE invoices
           SET subtotal_cents = ?, total_cents = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).bind(totals.subtotalCents, totals.totalCents, inv.id),
      );
    }
  }

  await c.env.DB.batch(statements);

  const verb = body.decision === 'approved' ? 'APPROVED' : 'DECLINED';
  const priceTag = row.amount_cents > 0 ? ` (${formatCents(row.amount_cents, row.currency)})` : '';
  await sendTelegramAlert(
    c.env,
    row.telegram_chat_id,
    `Customer ${verb}${priceTag}: ${row.issue_title} on ${row.vehicle_label ?? 'vehicle'}${customerNote ? ` — "${customerNote}"` : ''}`,
  );

  await broadcastSyncEvent(c.env, row.business_id, {
    type: 'issue_decided',
    job_id: row.job_id,
    public_token: row.public_token,
  });

  return c.json({ ok: true, status: body.decision }, 200);
});

publicRoutes.get('/media/:id', async (c) => {
  const mediaId = c.req.param('id');
  if (!mediaId || !/^med_[A-Za-z0-9_-]{8,48}$/.test(mediaId)) {
    return c.json({ error: 'Not found' }, 404);
  }

  const row = await c.env.DB.prepare(
    `SELECT content_type, data FROM media_uploads WHERE id = ? LIMIT 1`,
  )
    .bind(mediaId)
    .first<{ content_type: string; data: ArrayBuffer | Uint8Array | number[] }>();

  const allowedMediaTypes = new Set(['image/webp', 'image/jpeg', 'image/png']);
  if (!row || !allowedMediaTypes.has(row.content_type)) {
    return c.json({ error: 'Media not found' }, 404);
  }

  const bodyBytes =
    row.data instanceof ArrayBuffer
      ? row.data
      : row.data instanceof Uint8Array
        ? row.data
        : new Uint8Array(row.data);

  return new Response(bodyBytes, {
    status: 200,
    headers: {
      'Content-Type': row.content_type,
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

publicRoutes.get('/quote/:slug', async (c) => {
  const slug = c.req.param('slug');
  const biz = await c.env.DB.prepare(
    `SELECT name, slug, currency, booking_url FROM businesses WHERE slug = ? LIMIT 1`,
  )
    .bind(slug)
    .first<{ name: string; slug: string; currency: string; booking_url: string | null }>();

  if (!biz) {
    return c.json({ error: 'Shop not found' }, 404);
  }

  const payload: PublicQuoteInfo = {
    shop_name: biz.name,
    slug: biz.slug,
    currency: biz.currency,
    booking_url: biz.booking_url,
    turnstile_site_key: c.env.TURNSTILE_SITE_KEY ?? null,
    services: DEFAULT_QUOTE_SERVICES,
  };
  return c.json(payload, 200);
});

publicRoutes.post('/quote/:slug', async (c) => {
  const slug = c.req.param('slug');
  const ip =
    c.req.header('CF-Connecting-IP') ??
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local';
  if (!checkQuoteRateLimit(ip)) {
    return c.json({ error: 'Too many quote requests. Please wait a minute.' }, 429);
  }

  let body: Partial<SubmitQuoteInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  // Honeypot anti-spam trap (bots fill hidden website_hp field)
  if (typeof body.website_hp === 'string' && body.website_hp.trim().length > 0) {
    return c.json({ ok: true, public_token: 'ignored', booking_url: null } satisfies SubmitQuoteResponse, 200);
  }

  const biz = await c.env.DB.prepare(
    `SELECT id, name, country, timezone, currency, booking_url, telegram_chat_id, niche_config
     FROM businesses WHERE slug = ? LIMIT 1`,
  )
    .bind(slug)
    .first<{
      id: string;
      name: string;
      country: T1Country;
      timezone: string;
      currency: string;
      booking_url: string | null;
      telegram_chat_id: string | null;
      niche_config: string;
    }>();

  if (!biz) {
    return c.json({ error: 'Shop not found' }, 404);
  }

  // Optional Turnstile verification when secret key is configured
  if (c.env.TURNSTILE_SECRET_KEY) {
    const token = typeof body.turnstile_token === 'string' ? body.turnstile_token : '';
    if (!token) {
      return c.json({ error: 'Human verification required' }, 400);
    }
    const formData = new URLSearchParams();
    formData.set('secret', c.env.TURNSTILE_SECRET_KEY);
    formData.set('response', token);
    formData.set('remoteip', ip);
    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
    });
    const verifyJson = (await verifyRes.json().catch(() => ({ success: false }))) as {
      success?: boolean;
    };
    if (!verifyJson.success) {
      return c.json({ error: 'Bot verification failed' }, 400);
    }
  }

  const serviceName = typeof body.service_name === 'string' ? body.service_name.trim() : '';
  const vehicleLabel = typeof body.vehicle_label === 'string' ? body.vehicle_label.trim() : '';
  const vehicleSize = typeof body.vehicle_size === 'string' ? body.vehicle_size.trim() : 'Sedan';
  const contactName = typeof body.contact_name === 'string' ? body.contact_name.trim() : '';
  const contactEmail =
    typeof body.contact_email === 'string' ? body.contact_email.trim().toLowerCase() : '';
  const contactPhone =
    typeof body.contact_phone === 'string'
      ? body.contact_phone.replace(/[^\d+]/g, '') || null
      : null;
  const preferredDate =
    typeof body.preferred_date === 'string' ? body.preferred_date.trim() || null : null;
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) || null : null;

  if (!serviceName || serviceName.length > 160 || !vehicleLabel || vehicleLabel.length > 160 || !contactName || contactName.length > 120) {
    return c.json({ error: 'Valid service, vehicle, and name are required' }, 400);
  }
  if (!contactEmail || !isValidEmail(contactEmail)) {
    return c.json({ error: 'Valid email is required' }, 400);
  }
  if (body.email_opt_in !== true) {
    return c.json({ error: 'Consent checkbox is required to receive your quote' }, 400);
  }

  const matchedService = DEFAULT_QUOTE_SERVICES.find(
    (s) => s.name.toLowerCase() === serviceName.toLowerCase(),
  );
  const basePriceCents = matchedService?.starting_price_cents ?? 0;

  let contactId: string | null = null;
  let unsubToken = `unsub_${generateToken(18)}`;
  const existingContact = await c.env.DB.prepare(
    `SELECT id, unsubscribe_token FROM contacts WHERE business_id = ? AND email = ? LIMIT 1`,
  )
    .bind(biz.id, contactEmail)
    .first<{ id: string; unsubscribe_token: string }>();

  const statements: D1PreparedStatement[] = [];
  if (existingContact) {
    contactId = existingContact.id;
    unsubToken = existingContact.unsubscribe_token;
    statements.push(
      c.env.DB.prepare(
        `UPDATE contacts SET name = ?, phone_e164 = COALESCE(?, phone_e164), email_opt_in = 1, unsubscribed = 0 WHERE id = ?`,
      ).bind(contactName, contactPhone, contactId),
    );
  } else {
    contactId = `cnt_${generateToken(10)}`;
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO contacts (id, business_id, name, email, phone_e164, email_opt_in, unsubscribe_token)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      ).bind(contactId, biz.id, contactName, contactEmail, contactPhone, unsubToken),
    );
  }

  const assetId = `ast_${generateToken(10)}`;
  const jobId = `job_${generateToken(10)}`;
  const publicToken = `trk_${generateToken(18)}`;
  const reviewToken = `rev_${generateToken(18)}`;
  const invoiceId = `inv_${generateToken(10)}`;
  const invoiceItemId = `ivi_${generateToken(10)}`;
  const invoiceNumber = `INV-${new Date().getUTCFullYear()}-${generateToken(3).toUpperCase()}`;
  const fullNotes = [preferredDate ? `Preferred: ${preferredDate}` : null, notes]
    .filter(Boolean)
    .join(' • ');

  statements.push(
    c.env.DB.prepare(
      `INSERT INTO assets (id, business_id, contact_id, label, attributes) VALUES (?, ?, ?, ?, ?)`,
    ).bind(assetId, biz.id, contactId, vehicleLabel, JSON.stringify({ size: vehicleSize })),
    c.env.DB.prepare(
      `INSERT INTO jobs (id, business_id, contact_id, asset_id, public_token, review_token, pipeline_status, bay_stage, service_name, base_price_cents, notes)
       VALUES (?, ?, ?, ?, ?, ?, 'new_lead', 'dropped_off', ?, ?, ?)`,
    ).bind(
      jobId,
      biz.id,
      contactId,
      assetId,
      publicToken,
      reviewToken,
      serviceName,
      basePriceCents,
      fullNotes || null,
    ),
    c.env.DB.prepare(
      `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
       VALUES (?, ?, 'stage_change', 'Quote Requested', ?, 1)`,
    ).bind(`evt_${generateToken(10)}`, jobId, `${serviceName} (${vehicleSize})`),
    c.env.DB.prepare(
      `INSERT INTO invoices (id, job_id, business_id, invoice_number, subtotal_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(invoiceId, jobId, biz.id, invoiceNumber, basePriceCents, basePriceCents),
    c.env.DB.prepare(
      `INSERT INTO invoice_items (id, invoice_id, description, amount_cents, sort_order)
       VALUES (?, ?, ?, ?, 0)`,
    ).bind(invoiceItemId, invoiceId, serviceName, basePriceCents),
  );

  await c.env.DB.batch(statements);

  const config = parseNicheConfig(biz.niche_config);
  await enqueueJobAutomations(c.env.DB, {
    businessId: biz.id,
    jobId,
    contactId,
    timezone: biz.timezone,
    startHour: config.quiet_hours?.start_hour ?? 9,
    endHour: config.quiet_hours?.end_hour ?? 19,
    items: [
      { workflowType: 'lead_followup_1', delayHours: 48 },
      { workflowType: 'lead_followup_2', delayHours: 120 },
    ],
  });

  // Immediate (<60s) Speed-to-Lead auto-responder + owner Telegram push
  const appOrigin = resolvePublicAppOrigin(c.env, c.req.url);
  const unsubUrl = `${appOrigin}/unsubscribe/${encodeURIComponent(unsubToken)}`;
  const safeBookingUrl =
    biz.booking_url &&
    (biz.booking_url.startsWith('https://') || biz.booking_url.startsWith('http://'))
      ? biz.booking_url
      : null;
  const bookingCta = safeBookingUrl
    ? `<p><a href="${escapeHtml(safeBookingUrl)}">Book Your Drop-Off Time</a></p>`
    : '';
  const priceLine =
    basePriceCents > 0
      ? `Estimated starting price: ${formatCents(basePriceCents, biz.currency)}.`
      : 'Our team will confirm your exact quote shortly.';

  await sendTransactionalEmail(c.env, {
    to: contactEmail,
    subject: `Your ${serviceName} quote request — ${biz.name}`,
    text: `Hi ${contactName}, thanks for reaching out to ${biz.name} about ${serviceName} for your ${vehicleLabel}! ${priceLine}${safeBookingUrl ? ` Book anytime: ${safeBookingUrl}` : ''}\n\nUnsubscribe: ${unsubUrl}`,
    html: `<p>Hi ${escapeHtml(contactName)},</p><p>Thanks for requesting a quote from <strong>${escapeHtml(biz.name)}</strong> for <strong>${escapeHtml(serviceName)}</strong> on your <strong>${escapeHtml(vehicleLabel)}</strong>.</p><p>${escapeHtml(priceLine)}</p>${bookingCta}<p style="font-size:12px;color:#64748b"><a href="${escapeHtml(unsubUrl)}">Unsubscribe</a></p>`,
  });

  await sendTelegramAlert(
    c.env,
    biz.telegram_chat_id,
    `NEW LEAD: ${contactName} — ${vehicleLabel} (${serviceName})${preferredDate ? ` • Pref: ${preferredDate}` : ''}`,
  );

  await broadcastSyncEvent(c.env, biz.id, {
    type: 'job_created',
    job_id: jobId,
    public_token: publicToken,
  });

  return c.json(
    {
      ok: true,
      public_token: publicToken,
      booking_url: biz.booking_url,
    } satisfies SubmitQuoteResponse,
    201,
  );
});
