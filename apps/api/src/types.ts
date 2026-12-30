import {
  DEFAULT_AUTO_DETAILING_CONFIG,
  type AuthUser,
  type BusinessSummary,
  type NicheConfig,
  type T1Country,
  type UserRole,
} from '@crm/shared';

export interface Env {
  DB: D1Database;
  SYNC_ROOM?: DurableObjectNamespace;
  APP_ENV?: string;
  ALLOWED_ORIGINS?: string;
  PUBLIC_APP_URL?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  TELEGRAM_BOT_TOKEN?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_KEY?: string;
  SUPABASE_BUCKET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}

export interface AuthContext {
  user: AuthUser;
  business: BusinessSummary;
  sessionId: string;
}

export type AppVariables = {
  auth: AuthContext;
};

export interface AuthSessionRow {
  session_id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  user_role: UserRole;
  business_id: string;
  business_slug: string;
  business_name: string;
  business_niche: string;
  business_country: T1Country;
  business_timezone: string;
  business_currency: string;
  google_place_id: string | null;
  booking_url: string | null;
  niche_config: string;
}

export function parseNicheConfig(raw: string): NicheConfig {
  try {
    return JSON.parse(raw) as NicheConfig;
  } catch {
    return DEFAULT_AUTO_DETAILING_CONFIG;
  }
}
