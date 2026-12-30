import type { Env } from '../types';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string | null;
}

export interface NotificationResult {
  sent: boolean;
  provider: 'resend' | 'brevo' | 'telegram' | 'dev_log' | 'skipped';
  error?: string;
}

/**
 * Sends instant owner/tech push notification via free Telegram Bot API.
 * Never throws; failures are logged cleanly so core CRM writes succeed.
 */
export async function sendTelegramAlert(
  env: Env,
  chatId: string | null | undefined,
  text: string,
): Promise<NotificationResult> {
  if (!env.TELEGRAM_BOT_TOKEN || !chatId) {
    return { sent: false, provider: 'skipped' };
  }
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(env.TELEGRAM_BOT_TOKEN)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
      },
    );
    if (!res.ok) {
      return { sent: false, provider: 'telegram', error: `HTTP ${res.status}` };
    }
    return { sent: true, provider: 'telegram' };
  } catch (err) {
    return {
      sent: false,
      provider: 'telegram',
      error: err instanceof Error ? err.message : 'network error',
    };
  }
}

/**
 * Sends transactional email via free-tier Resend (100/day) or Brevo (300/day).
 * Falls back to safe structured console log in local dev when API keys are absent.
 */
export async function sendTransactionalEmail(
  env: Env,
  msg: EmailMessage,
): Promise<NotificationResult> {
  const from = env.EMAIL_FROM || 'CRM Updates <onboarding@resend.dev>';

  if (env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [msg.to],
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
        }),
      });
      if (!res.ok) {
        return { sent: false, provider: 'resend', error: `HTTP ${res.status}` };
      }
      return { sent: true, provider: 'resend' };
    } catch (err) {
      return {
        sent: false,
        provider: 'resend',
        error: err instanceof Error ? err.message : 'network error',
      };
    }
  }

  if (env.BREVO_API_KEY) {
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { email: from.match(/<([^>]+)>/)?.[1] ?? from },
          to: [{ email: msg.to }],
          subject: msg.subject,
          htmlContent: msg.html,
          textContent: msg.text,
          ...(msg.replyTo ? { replyTo: { email: msg.replyTo } } : {}),
        }),
      });
      if (!res.ok) {
        return { sent: false, provider: 'brevo', error: `HTTP ${res.status}` };
      }
      return { sent: true, provider: 'brevo' };
    } catch (err) {
      return {
        sent: false,
        provider: 'brevo',
        error: err instanceof Error ? err.message : 'network error',
      };
    }
  }

  console.info(`[dev-email] to=${msg.to} subject="${msg.subject}"`);
  return { sent: true, provider: 'dev_log' };
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
