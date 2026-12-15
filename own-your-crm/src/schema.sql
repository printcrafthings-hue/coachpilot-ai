CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,            -- 'messenger' or 'web'
  external_id TEXT NOT NULL,        -- Messenger PSID or web session id
  name TEXT, phone TEXT,
  needs_human INTEGER DEFAULT 0, handoff_reason TEXT,
  created_at INTEGER, last_msg_at INTEGER,
  UNIQUE(channel, external_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages(lead_id, id);
CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  starts_at INTEGER NOT NULL,       -- epoch ms (UTC)
  lead_id INTEGER,                  -- null = open
  attendance TEXT,                  -- null, 'showed', 'no_show'
  reminded_24 INTEGER DEFAULT 0, reminded_2 INTEGER DEFAULT 0, remind_failed INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_slots_time ON slots(starts_at);
