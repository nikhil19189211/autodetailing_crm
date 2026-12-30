export type T1Country = 'US' | 'UK' | 'CA' | 'AU' | 'NZ';
export type UserRole = 'owner' | 'tech';
export type PipelineStatus = 'new_lead' | 'booked' | 'in_bay' | 'ready' | 'delivered' | 'lost';
export type IssueStatus = 'pending' | 'approved' | 'declined';
export type PaymentStatus = 'unpaid' | 'paid_cash' | 'paid_card' | 'paid_transfer';

export interface BayStageConfig {
  key: string;
  label: string;
  notify_email: boolean;
}

export interface NicheConfig {
  terminology: {
    customer: string;
    asset: string;
    job: string;
    workspace: string;
  };
  bay_stages: BayStageConfig[];
  quiet_hours: {
    start_hour: number;
    end_hour: number;
  };
  review_delays_hours: number[];
  reactivation_days: number;
  aftercare_tips: string[];
}

export interface BusinessSummary {
  id: string;
  slug: string;
  name: string;
  niche: string;
  country: T1Country;
  timezone: string;
  currency: string;
  google_place_id: string | null;
  booking_url: string | null;
  niche_config: NicheConfig;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  business_id: string;
}

export interface AuthSessionResponse {
  token?: string;
  user: AuthUser;
  business: BusinessSummary;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  db_ok: boolean;
  latency_ms: number;
  timestamp: string;
}

export interface JobSummary {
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
  asset_label: string;
  plate_or_ref: string | null;
  pending_issue_count: number;
  invoice_total_cents: number;
  payment_status: PaymentStatus;
}

export interface JobEventItem {
  id: string;
  event_type: string;
  title: string;
  detail: string | null;
  visible_to_customer: boolean;
  created_at: string;
}

export interface IssueRequestItem {
  id: string;
  title: string;
  description: string;
  photo_url: string | null;
  amount_cents: number;
  requires_approval: boolean;
  status: IssueStatus;
  customer_note: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface InvoiceLineItem {
  id: string;
  source_issue_id: string | null;
  description: string;
  amount_cents: number;
  sort_order: number;
}

export interface InvoiceSummary {
  id: string;
  invoice_number: string;
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  payment_status: PaymentStatus;
  paid_at: string | null;
  sent_at: string | null;
  items: InvoiceLineItem[];
}

export interface JobDetail {
  job: JobSummary;
  notes: string | null;
  asset_attributes: Record<string, unknown>;
  events: JobEventItem[];
  issues: IssueRequestItem[];
  invoice: InvoiceSummary | null;
}

export interface CreateJobInput {
  contact_name: string;
  contact_email?: string;
  contact_phone?: string;
  vehicle_label: string;
  plate_or_ref?: string;
  service_name: string;
  base_price_cents: number;
  pipeline_status?: PipelineStatus;
  bay_stage?: string;
  estimated_ready_at?: string | null;
  notes?: string;
}

export interface UpdateStageInput {
  pipeline_status?: PipelineStatus;
  bay_stage?: string;
  estimated_ready_at?: string | null;
  note?: string;
}

export interface CreateIssueInput {
  title: string;
  description: string;
  photo_url?: string | null;
  amount_cents: number;
  requires_approval?: boolean;
}

export interface DecideIssueInput {
  decision: 'approved' | 'declined';
  customer_note?: string;
}

export interface UpdateInvoiceInput {
  items: {
    source_issue_id?: string | null;
    description: string;
    amount_cents: number;
  }[];
  discount_cents: number;
  tax_cents: number;
  payment_status: PaymentStatus;
}

export interface UploadPhotoResponse {
  photo_url: string;
  size_bytes: number;
  content_type: string;
}

export type AutomationWorkflowType =
  | 'lead_followup_1'
  | 'lead_followup_2'
  | 'review_1'
  | 'review_2'
  | 'reactivation_180d';

export type AutomationStatus = 'pending' | 'sent' | 'cancelled' | 'failed';

export interface AutomationQueueItem {
  id: string;
  job_id: string;
  contact_name: string;
  vehicle_label: string;
  workflow_type: AutomationWorkflowType;
  run_after: string;
  status: AutomationStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

export interface PublicQuoteInfo {
  shop_name: string;
  slug: string;
  currency: string;
  booking_url: string | null;
  turnstile_site_key: string | null;
  services: { name: string; starting_price_cents: number }[];
}

export interface SubmitQuoteInput {
  service_name: string;
  vehicle_label: string;
  vehicle_size?: string;
  contact_name: string;
  contact_email: string;
  contact_phone?: string;
  preferred_date?: string;
  notes?: string;
  email_opt_in: boolean;
  turnstile_token?: string;
  website_hp?: string;
}

export interface SubmitQuoteResponse {
  ok: boolean;
  public_token: string;
  booking_url: string | null;
}

export interface UpdateBusinessSettingsInput {
  name: string;
  country: T1Country;
  timezone: string;
  currency: string;
  phone?: string | null;
  email?: string | null;
  google_place_id?: string | null;
  booking_url?: string | null;
  telegram_chat_id?: string | null;
  aftercare_tips?: string[];
  quiet_hours?: { start_hour: number; end_hour: number };
}

export interface PublicTrackerPayload {
  shop: {
    name: string;
    phone: string | null;
    email: string | null;
    currency: string;
    timezone: string;
    google_review_url: string | null;
    bay_stages: BayStageConfig[];
    aftercare_tips: string[];
  };
  job: {
    public_token: string;
    pipeline_status: PipelineStatus;
    bay_stage: string;
    service_name: string;
    estimated_ready_at: string | null;
    delivered_at: string | null;
    vehicle_label: string;
    plate_or_ref: string | null;
  };
  events: JobEventItem[];
  issues: IssueRequestItem[];
  invoice: InvoiceSummary | null;
}

export interface SyncEvent {
  type: 'job_created' | 'job_updated' | 'issue_created' | 'issue_decided' | 'invoice_updated' | 'connected';
  job_id?: string;
  public_token?: string;
  ts: number;
}

export const PIPELINE_COLUMNS: { key: PipelineStatus; label: string }[] = [
  { key: 'new_lead', label: 'New Lead' },
  { key: 'booked', label: 'Booked' },
  { key: 'in_bay', label: 'In Bay' },
  { key: 'ready', label: 'Ready for Pickup' },
  { key: 'delivered', label: 'Delivered' },
];

export const DEFAULT_AUTO_DETAILING_CONFIG: NicheConfig = {
  terminology: {
    customer: 'Car Owner',
    asset: 'Vehicle',
    job: 'Job',
    workspace: 'Bay',
  },
  bay_stages: [
    { key: 'dropped_off', label: 'Dropped Off', notify_email: true },
    { key: 'wash_decon', label: 'Wash & Decon', notify_email: false },
    { key: 'paint_correction', label: 'Paint Correction', notify_email: false },
    { key: 'coating_detailing', label: 'Coating / Detailing', notify_email: true },
    { key: 'final_qc', label: 'Final QC & Curing', notify_email: false },
    { key: 'ready_for_pickup', label: 'Ready for Pickup', notify_email: true },
    { key: 'delivered', label: 'Delivered', notify_email: false },
  ],
  quiet_hours: { start_hour: 9, end_hour: 19 },
  review_delays_hours: [2, 72],
  reactivation_days: 180,
  aftercare_tips: [
    'Avoid washing your vehicle for 7 days while coatings cure.',
    'Use pH-neutral soap and clean microfiber towels only.',
    'Remove bird droppings or tree sap promptly with detail spray.',
  ],
};
