-- Zero-config $0 media table (fallback when external Supabase Storage / R2 keys are not set)
CREATE TABLE IF NOT EXISTS media_uploads (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_media_biz ON media_uploads(business_id, created_at);
