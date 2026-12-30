import { Hono } from 'hono';
import type { T1Country, UpdateBusinessSettingsInput } from '@crm/shared';
import { broadcastSyncEvent } from '../durable/ShopSyncRoom';
import { isValidEmail } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import type { AppVariables, Env } from '../types';

const VALID_COUNTRIES = new Set<T1Country>(['US', 'UK', 'CA', 'AU', 'NZ']);

export const businessRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

businessRoutes.use('*', requireAuth);

businessRoutes.patch('/settings', async (c) => {
  const { user, business } = c.get('auth');
  if (user.role !== 'owner') {
    return c.json({ error: 'Owner role required to update shop settings' }, 403);
  }

  let body: Partial<UpdateBusinessSettingsInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 120) {
    return c.json({ error: 'Shop name is required (max 120 chars)' }, 400);
  }

  const country: T1Country =
    body.country && VALID_COUNTRIES.has(body.country) ? body.country : business.country;

  const timezone = typeof body.timezone === 'string' ? body.timezone.trim() : business.timezone;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    return c.json({ error: 'Invalid IANA timezone' }, 400);
  }

  const currency =
    typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
      ? body.currency.trim().toUpperCase()
      : business.currency;

  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) || null : null;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) || null : null;
  if (email && !isValidEmail(email)) {
    return c.json({ error: 'Invalid shop email address' }, 400);
  }
  const googlePlaceId =
    typeof body.google_place_id === 'string'
      ? body.google_place_id.trim().slice(0, 128) || null
      : null;
  if (googlePlaceId && !/^[A-Za-z0-9_-]{5,128}$/.test(googlePlaceId)) {
    return c.json({ error: 'Invalid Google Place ID format' }, 400);
  }
  const bookingUrl =
    typeof body.booking_url === 'string' ? body.booking_url.trim().slice(0, 500) || null : null;
  if (bookingUrl && !bookingUrl.startsWith('https://') && !bookingUrl.startsWith('http://')) {
    return c.json({ error: 'Booking URL must start with http:// or https://' }, 400);
  }
  const telegramChatId =
    typeof body.telegram_chat_id === 'string'
      ? body.telegram_chat_id.trim().slice(0, 64) || null
      : null;

  const nextConfig = {
    ...business.niche_config,
    ...(Array.isArray(body.aftercare_tips)
      ? {
          aftercare_tips: body.aftercare_tips
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 10),
        }
      : {}),
    ...(body.quiet_hours &&
    Number.isInteger(body.quiet_hours.start_hour) &&
    Number.isInteger(body.quiet_hours.end_hour) &&
    body.quiet_hours.start_hour >= 0 &&
    body.quiet_hours.start_hour < body.quiet_hours.end_hour &&
    body.quiet_hours.end_hour <= 23
      ? { quiet_hours: body.quiet_hours }
      : {}),
  };

  await c.env.DB.prepare(
    `UPDATE businesses
     SET name = ?,
         country = ?,
         timezone = ?,
         currency = ?,
         phone = COALESCE(?, phone),
         email = COALESCE(?, email),
         google_place_id = ?,
         booking_url = ?,
         telegram_chat_id = COALESCE(?, telegram_chat_id),
         niche_config = ?
     WHERE id = ?`,
  )
    .bind(
      name,
      country,
      timezone,
      currency,
      phone,
      email,
      googlePlaceId,
      bookingUrl,
      telegramChatId,
      JSON.stringify(nextConfig),
      business.id,
    )
    .run();

  await broadcastSyncEvent(c.env, business.id, { type: 'job_updated' });

  return c.json(
    {
      business: {
        ...business,
        name,
        country,
        timezone,
        currency,
        google_place_id: googlePlaceId,
        booking_url: bookingUrl,
        niche_config: nextConfig,
      },
    },
    200,
  );
});
