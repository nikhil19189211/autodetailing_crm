-- Demo T1 Business Seed (US Auto Detailing Shop)
INSERT OR IGNORE INTO businesses (
  id, slug, name, niche, country, timezone, currency, phone, email, google_place_id, booking_url, niche_config
) VALUES (
  'biz_apex_01',
  'apex-detailing',
  'Apex Precision Detailing',
  'auto_detailing',
  'US',
  'America/Chicago',
  'USD',
  '+15125550199',
  'hello@apexdetail.demo',
  'ChIJN1t_tDeuEmsRUsoyG83frY4',
  'https://cal.com/apex-detailing',
  '{"terminology":{"customer":"Car Owner","asset":"Vehicle","job":"Job","workspace":"Bay"},"bay_stages":[{"key":"dropped_off","label":"Dropped Off","notify_email":true},{"key":"wash_decon","label":"Wash & Decon","notify_email":false},{"key":"paint_correction","label":"Paint Correction","notify_email":false},{"key":"coating_detailing","label":"Coating / Detailing","notify_email":true},{"key":"final_qc","label":"Final QC & Curing","notify_email":false},{"key":"ready_for_pickup","label":"Ready for Pickup","notify_email":true},{"key":"delivered","label":"Delivered","notify_email":false}],"quiet_hours":{"start_hour":9,"end_hour":19},"review_delays_hours":[2,72],"reactivation_days":180,"aftercare_tips":["Avoid washing your vehicle for 7 days while coatings cure.","Use pH-neutral soap and clean microfiber towels only.","Remove bird droppings or tree sap promptly with detail spray."]}'
);

-- Demo Owner (DemoOwner!2026) & Bay Technician (DemoTech!2026)
INSERT OR IGNORE INTO users (id, business_id, name, email, role, password_hash) VALUES
(
  'usr_owner_01',
  'biz_apex_01',
  'Marcus Vance',
  'owner@apexdetail.demo',
  'owner',
  'pbkdf2_sha256$100000$375d02f516e26a21ff368e34d028fdb5$609cb3e452fea5e74209c2308ac664d936d2dfdb8e4b4e7d5d685fa42aa11746'
),
(
  'usr_tech_01',
  'biz_apex_01',
  'Devon Brooks',
  'tech@apexdetail.demo',
  'tech',
  'pbkdf2_sha256$100000$735d83b19776561ad9ba68da7bd0003f$963274ba590fd3b7853033dd3bb487428accb2c309069dd62d7afb03bdba9074'
);

-- Sample Contacts, Vehicles, and Active Jobs
INSERT OR IGNORE INTO contacts (id, business_id, name, email, phone_e164, email_opt_in, sms_opt_in, unsubscribe_token) VALUES
('cnt_01', 'biz_apex_01', 'Elena Rostova', 'elena@example.com', '+15125550142', 1, 1, 'unsub_demo_elena_9f8a7b6c5d4e'),
('cnt_02', 'biz_apex_01', 'Jordan Blake', 'jordan@example.com', '+15125550178', 1, 0, 'unsub_demo_jordan_1a2b3c4d5e6f');

INSERT OR IGNORE INTO assets (id, business_id, contact_id, label, plate_or_ref, attributes) VALUES
('ast_01', 'biz_apex_01', 'cnt_01', '2023 BMW M3 (Sapphire Black)', 'ATX-9042', '{"make":"BMW","model":"M3","year":2023,"size":"Sedan","color":"Sapphire Black"}'),
('ast_02', 'biz_apex_01', 'cnt_02', '2024 Porsche Macan S (Chalk)', 'TX-7718K', '{"make":"Porsche","model":"Macan S","year":2024,"size":"SUV","color":"Chalk"}');

INSERT OR IGNORE INTO jobs (id, business_id, contact_id, asset_id, public_token, review_token, pipeline_status, bay_stage, service_name, base_price_cents, estimated_ready_at) VALUES
('job_01', 'biz_apex_01', 'cnt_01', 'ast_01', 'trk_9f8a7b6c5d4e3f2a1b0c9d8e', 'rev_9f8a7b6c5d4e3f2a1b0c9d8e', 'in_bay', 'paint_correction', '5-Year Ceramic Coating + 2-Step Correction', 149900, datetime('now', '+4 hours')),
('job_02', 'biz_apex_01', 'cnt_02', 'ast_02', 'trk_1a2b3c4d5e6f7a8b9c0d1e2f', 'rev_1a2b3c4d5e6f7a8b9c0d1e2f', 'booked', 'dropped_off', 'Full Interior & Exterior Detail', 34900, datetime('now', '+1 day'));

INSERT OR IGNORE INTO job_events (id, job_id, event_type, title, detail, visible_to_customer) VALUES
('evt_01', 'job_01', 'stage_change', 'Dropped Off', 'Vehicle checked in and pre-inspected in Bay 1.', 1),
('evt_02', 'job_01', 'stage_change', 'Wash & Decon', 'Foam bath, iron decon, and clay bar completed.', 1),
('evt_03', 'job_01', 'stage_change', 'Paint Correction', 'Removing swirl marks before ceramic application.', 1);

INSERT OR IGNORE INTO invoices (id, job_id, business_id, invoice_number, subtotal_cents, total_cents, payment_status) VALUES
('inv_01', 'job_01', 'biz_apex_01', 'INV-2026-0001', 149900, 149900, 'unpaid'),
('inv_02', 'job_02', 'biz_apex_01', 'INV-2026-0002', 34900, 34900, 'unpaid');

INSERT OR IGNORE INTO invoice_items (id, invoice_id, description, amount_cents, sort_order) VALUES
('ivi_01', 'inv_01', '5-Year Ceramic Coating + 2-Step Correction', 149900, 0),
('ivi_02', 'inv_02', 'Full Interior & Exterior Detail', 34900, 0);
