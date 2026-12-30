import { Hono } from 'hono';
import type { AutomationQueueItem } from '@crm/shared';
import { processAutomationQueue } from '../lib/automations';
import { requireAuth } from '../middleware/auth';
import type { AppVariables, Env } from '../types';

export const automationRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

automationRoutes.use('*', requireAuth);

automationRoutes.get('/', async (c) => {
  const { business } = c.get('auth');
  const rows = await c.env.DB.prepare(
    `SELECT
       q.id,
       q.job_id,
       c.name AS contact_name,
       COALESCE(a.label, j.service_name) AS vehicle_label,
       q.workflow_type,
       q.run_after,
       q.status,
       q.attempts,
       q.last_error,
       q.created_at
     FROM automation_queue q
     INNER JOIN jobs j ON j.id = q.job_id
     INNER JOIN contacts c ON c.id = q.contact_id
     LEFT JOIN assets a ON a.id = j.asset_id
     WHERE q.business_id = ?
     ORDER BY q.created_at DESC, q.rowid DESC
     LIMIT 100`,
  )
    .bind(business.id)
    .all<AutomationQueueItem>();

  return c.json({ items: rows.results }, 200);
});

automationRoutes.post('/run-due', async (c) => {
  const { business } = c.get('auth');
  const summary = await processAutomationQueue(c.env, 25, business.id);
  return c.json(summary, 200);
});
