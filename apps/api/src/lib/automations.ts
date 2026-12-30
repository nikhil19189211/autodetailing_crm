import type { AutomationWorkflowType } from '@crm/shared';
import { generateToken } from './crypto';
import { resolvePublicAppOrigin } from './http';
import { escapeHtml, sendTransactionalEmail } from './notifications';
import { clampToShopDaytime, toSqliteUtc } from './quiet-hours';
import { parseNicheConfig, type Env } from '../types';

interface DueAutomationRow {
  id: string;
  business_id: string;
  job_id: string;
  contact_id: string;
  workflow_type: AutomationWorkflowType;
  attempts: number;
  business_name: string;
  business_slug: string;
  timezone: string;
  booking_url: string | null;
  google_place_id: string | null;
  niche_config: string;
  pipeline_status: string;
  service_name: string;
  public_token: string;
  review_token: string;
  review_clicked_at: string | null;
  vehicle_label: string | null;
  contact_name: string;
  contact_email: string | null;
  unsubscribed: number;
  unsubscribe_token: string;
}

export async function enqueueJobAutomations(
  db: D1Database,
  opts: {
    businessId: string;
    jobId: string;
    contactId: string;
    timezone: string;
    startHour: number;
    endHour: number;
    items: { workflowType: AutomationWorkflowType; delayHours: number }[];
  },
): Promise<void> {
  const now = Date.now();
  const statements = opts.items.map((item) => {
    const rawTarget = new Date(now + item.delayHours * 3600_000);
    const clamped = clampToShopDaytime(rawTarget, opts.timezone, opts.startHour, opts.endHour);
    return db
      .prepare(
        `INSERT INTO automation_queue (id, business_id, job_id, contact_id, workflow_type, run_after)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `aut_${generateToken(10)}`,
        opts.businessId,
        opts.jobId,
        opts.contactId,
        item.workflowType,
        toSqliteUtc(clamped),
      );
  });

  if (statements.length > 0) {
    await db.batch(statements);
  }
}

export async function cancelPendingLeadFollowups(db: D1Database, jobId: string): Promise<void> {
  await db
    .prepare(
      `UPDATE automation_queue
       SET status = 'cancelled'
       WHERE job_id = ? AND status = 'pending' AND workflow_type IN ('lead_followup_1', 'lead_followup_2')`,
    )
    .bind(jobId)
    .run();
}

export interface ProcessAutomationsResult {
  processed: number;
  sent: number;
  cancelled: number;
  deferred: number;
  failed: number;
}

export async function processAutomationQueue(
  env: Env,
  limit = 25,
  businessId?: string,
): Promise<ProcessAutomationsResult> {
  const result: ProcessAutomationsResult = {
    processed: 0,
    sent: 0,
    cancelled: 0,
    deferred: 0,
    failed: 0,
  };

  const whereParts = [`q.status = 'pending'`, `q.run_after <= datetime('now')`];
  const params: unknown[] = [];
  if (businessId) {
    whereParts.push(`q.business_id = ?`);
    params.push(businessId);
  }
  params.push(limit);

  const rows = await env.DB.prepare(
    `SELECT
       q.id, q.business_id, q.job_id, q.contact_id, q.workflow_type, q.attempts,
       b.name AS business_name, b.slug AS business_slug, b.timezone, b.booking_url, b.google_place_id, b.niche_config,
       j.pipeline_status, j.service_name, j.public_token, j.review_token, j.review_clicked_at,
       a.label AS vehicle_label,
       c.name AS contact_name, c.email AS contact_email, c.unsubscribed, c.unsubscribe_token
     FROM automation_queue q
     INNER JOIN businesses b ON b.id = q.business_id
     INNER JOIN jobs j ON j.id = q.job_id
     INNER JOIN contacts c ON c.id = q.contact_id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE ${whereParts.join(' AND ')}
     ORDER BY q.run_after ASC
     LIMIT ?`,
  )
    .bind(...params)
    .all<DueAutomationRow>();

  const appOrigin = resolvePublicAppOrigin(env, 'http://localhost:5173');

  for (const row of rows.results) {
    result.processed += 1;

    // 1. Respect unsubscribes & missing email
    if (row.unsubscribed || !row.contact_email) {
      await env.DB.prepare(`UPDATE automation_queue SET status = 'cancelled' WHERE id = ?`)
        .bind(row.id)
        .run();
      result.cancelled += 1;
      continue;
    }

    // 2. State-aware cancellations
    const isLeadFollowup =
      row.workflow_type === 'lead_followup_1' || row.workflow_type === 'lead_followup_2';
    if (isLeadFollowup && row.pipeline_status !== 'new_lead') {
      await env.DB.prepare(`UPDATE automation_queue SET status = 'cancelled' WHERE id = ?`)
        .bind(row.id)
        .run();
      result.cancelled += 1;
      continue;
    }
    if (row.workflow_type === 'review_2' && row.review_clicked_at) {
      await env.DB.prepare(`UPDATE automation_queue SET status = 'cancelled' WHERE id = ?`)
        .bind(row.id)
        .run();
      result.cancelled += 1;
      continue;
    }
    if (row.workflow_type === 'reactivation_180d') {
      const newerJob = await env.DB.prepare(
        `SELECT id FROM jobs WHERE contact_id = ? AND id != ? AND created_at > datetime('now', '-180 days') LIMIT 1`,
      )
        .bind(row.contact_id, row.job_id)
        .first<{ id: string }>();
      if (newerJob) {
        await env.DB.prepare(`UPDATE automation_queue SET status = 'cancelled' WHERE id = ?`)
          .bind(row.id)
          .run();
        result.cancelled += 1;
        continue;
      }
    }

    // 3. Enforce daytime quiet hours at send time as well
    const config = parseNicheConfig(row.niche_config);
    const nowUtc = new Date();
    const clampedNow = clampToShopDaytime(
      nowUtc,
      row.timezone,
      config.quiet_hours?.start_hour ?? 9,
      config.quiet_hours?.end_hour ?? 19,
    );
    if (clampedNow.getTime() > nowUtc.getTime() + 60_000) {
      await env.DB.prepare(`UPDATE automation_queue SET run_after = ? WHERE id = ?`)
        .bind(toSqliteUtc(clampedNow), row.id)
        .run();
      result.deferred += 1;
      continue;
    }

    // 4. Build message copy per workflow type
    const trackerUrl = `${appOrigin}/t/${encodeURIComponent(row.public_token)}`;
    const reviewUrl = `${appOrigin}/r/${encodeURIComponent(row.review_token)}`;
    const unsubUrl = `${appOrigin}/unsubscribe/${encodeURIComponent(row.unsubscribe_token)}`;
    const rawBookingUrl = row.booking_url || `${appOrigin}/quote/${encodeURIComponent(row.business_slug)}`;
    const bookingUrl =
      rawBookingUrl.startsWith('https://') || rawBookingUrl.startsWith('http://')
        ? rawBookingUrl
        : `${appOrigin}/quote/${encodeURIComponent(row.business_slug)}`;
    const safeTrackerHref = escapeHtml(trackerUrl);
    const safeReviewHref = escapeHtml(reviewUrl);
    const safeUnsubHref = escapeHtml(unsubUrl);
    const safeBookingHref = escapeHtml(bookingUrl);
    const vehicle = row.vehicle_label || 'your vehicle';
    const safeName = escapeHtml(row.contact_name);
    const safeShop = escapeHtml(row.business_name);
    const safeVehicle = escapeHtml(vehicle);

    let subject = '';
    let text = '';
    let html = '';

    if (row.workflow_type === 'lead_followup_1') {
      subject = `Checking in on your ${vehicle} quote — ${row.business_name}`;
      text = `Hi ${row.contact_name}, wanted to check if you had any questions about ${row.service_name} for your ${vehicle}. Book a slot anytime: ${bookingUrl}\n\nUnsubscribe: ${unsubUrl}`;
      html = `<p>Hi ${safeName},</p><p>Just checking if you had any questions about <strong>${escapeHtml(row.service_name)}</strong> for your <strong>${safeVehicle}</strong>.</p><p><a href="${safeBookingHref}">Book Your Drop-Off Slot</a></p><p style="font-size:12px;color:#64748b"><a href="${safeUnsubHref}">Unsubscribe</a></p>`;
    } else if (row.workflow_type === 'lead_followup_2') {
      subject = `Still looking to book ${row.service_name}? — ${row.business_name}`;
      text = `Hi ${row.contact_name}, we have bay openings this week for your ${vehicle}. Reserve a time here: ${bookingUrl}\n\nUnsubscribe: ${unsubUrl}`;
      html = `<p>Hi ${safeName},</p><p>We have bay openings this week for your <strong>${safeVehicle}</strong>. Let us know if you would like to grab a spot.</p><p><a href="${safeBookingHref}">Check Availability</a></p><p style="font-size:12px;color:#64748b"><a href="${safeUnsubHref}">Unsubscribe</a></p>`;
    } else if (row.workflow_type === 'review_1') {
      const tips = (config.aftercare_tips ?? []).map((t) => `<li>${escapeHtml(t)}</li>`).join('');
      const reviewSection = row.google_place_id
        ? `<p><strong>How did we do?</strong> A quick Google review helps our local team:<br/><a href="${safeReviewHref}">Leave a Google Review</a></p>`
        : '';
      subject = `Your ${vehicle} receipt & care guide — ${row.business_name}`;
      text = `Hi ${row.contact_name}, thank you for trusting ${row.business_name} with your ${vehicle}! View receipt & care tips: ${trackerUrl}${row.google_place_id ? `\n\nLeave a Google Review: ${reviewUrl}` : ''}\n\nUnsubscribe: ${unsubUrl}`;
      html = `<p>Hi ${safeName},</p><p>Thank you for trusting <strong>${safeShop}</strong> with your <strong>${safeVehicle}</strong>!</p><p><a href="${safeTrackerHref}">View Your Receipt &amp; Summary</a></p>${tips ? `<p><strong>Care Tips:</strong></p><ul>${tips}</ul>` : ''}${reviewSection}<p style="font-size:12px;color:#64748b"><a href="${safeUnsubHref}">Unsubscribe</a></p>`;
    } else if (row.workflow_type === 'review_2') {
      if (!row.google_place_id) {
        await env.DB.prepare(`UPDATE automation_queue SET status = 'cancelled' WHERE id = ?`)
          .bind(row.id)
          .run();
        result.cancelled += 1;
        continue;
      }
      subject = `Quick favor from ${row.business_name}?`;
      text = `Hi ${row.contact_name}, hope your ${vehicle} is still looking great! If you have 20 seconds, a quick Google review means a lot to our shop: ${reviewUrl}\n\nUnsubscribe: ${unsubUrl}`;
      html = `<p>Hi ${safeName},</p><p>Hope your <strong>${safeVehicle}</strong> is still looking great! If you have 20 seconds, a quick Google review helps our local shop tremendously:</p><p><a href="${safeReviewHref}">Leave a Google Review</a></p><p style="font-size:12px;color:#64748b"><a href="${safeUnsubHref}">Unsubscribe</a></p>`;
    } else {
      subject = `Time for a 6-month refresh on your ${vehicle}? — ${row.business_name}`;
      text = `Hi ${row.contact_name}, it has been 6 months since we serviced your ${vehicle}. Ready for a maintenance wash or coating top-up? Book here: ${bookingUrl}\n\nUnsubscribe: ${unsubUrl}`;
      html = `<p>Hi ${safeName},</p><p>It has been 6 months since we serviced your <strong>${safeVehicle}</strong>! Keeping your finish maintained preserves gloss and protection.</p><p><a href="${safeBookingHref}">Book a Maintenance Refresh</a></p><p style="font-size:12px;color:#64748b"><a href="${safeUnsubHref}">Unsubscribe</a></p>`;
    }

    const mailRes = await sendTransactionalEmail(env, { to: row.contact_email, subject, text, html });
    if (mailRes.sent) {
      await env.DB.batch([
        env.DB.prepare(`UPDATE automation_queue SET status = 'sent' WHERE id = ?`).bind(row.id),
        env.DB.prepare(
          `INSERT INTO job_events (id, job_id, event_type, title, detail, visible_to_customer)
           VALUES (?, ?, 'email_sent', ?, ?, 0)`,
        ).bind(`evt_${generateToken(10)}`, row.job_id, `Automation: ${row.workflow_type}`, subject),
      ]);
      result.sent += 1;
    } else {
      const nextAttempts = row.attempts + 1;
      const nextStatus = nextAttempts >= 3 ? 'failed' : 'pending';
      await env.DB.prepare(
        `UPDATE automation_queue
         SET status = ?, attempts = ?, last_error = ?, run_after = datetime('now', '+15 minutes')
         WHERE id = ?`,
      )
        .bind(nextStatus, nextAttempts, mailRes.error ?? 'send failed', row.id)
        .run();
      result.failed += 1;
    }
  }

  return result;
}
