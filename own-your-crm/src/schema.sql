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
-- v2: clients, packages, credits
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER UNIQUE,           -- set when the client came from a chat
  name TEXT NOT NULL, phone TEXT, email TEXT, notes TEXT,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, sessions INTEGER NOT NULL, price INTEGER NOT NULL, valid_days INTEGER,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  change INTEGER NOT NULL,          -- +sessions when a package is bought, -1 per attended/no-show session
  reason TEXT, package_id INTEGER, amount_paid INTEGER, slot_id INTEGER,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ledger_client ON credit_ledger(client_id);
ALTER TABLE slots ADD COLUMN client_id INTEGER;
-- v2: workout programs and nutrition plans (AI draft, coach edits)
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  kind TEXT NOT NULL,               -- 'workout' or 'nutrition'
  title TEXT, content TEXT NOT NULL, created_at INTEGER, updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_plans_client ON plans(client_id, kind);
-- v2: habits (coach ticks each day done)
CREATE TABLE IF NOT EXISTS habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL, name TEXT NOT NULL, active INTEGER DEFAULT 1, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS habit_logs (
  habit_id INTEGER NOT NULL, day TEXT NOT NULL,   -- 'YYYY-MM-DD' Manila date
  PRIMARY KEY (habit_id, day)
);
-- v2: POS (record of sales, no online payment gateway)
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER, item TEXT NOT NULL, amount INTEGER NOT NULL, method TEXT NOT NULL,
  ledger_id INTEGER, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sales_time ON sales(created_at);
-- v2: Content (from CoachCreator AI): 30-day content plans and reel scripts, AI draft, coach approves
CREATE TABLE IF NOT EXISTS content_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,               -- 'plan' (30-day plan) or 'script' (reel script)
  title TEXT, platform TEXT, post_date TEXT, content TEXT NOT NULL,
  status TEXT DEFAULT 'draft',      -- 'draft' or 'approved'
  created_at INTEGER, updated_at INTEGER
);
-- v3 (from Toothful CRM): lead pipeline, bot mode, client profile + health screening, check-ins, inventory
ALTER TABLE leads ADD COLUMN stage TEXT DEFAULT 'new';      -- new | contacted | booked | showed | lost
ALTER TABLE leads ADD COLUMN source TEXT;                   -- e.g. Walk-in, Referral, IG (manual leads)
ALTER TABLE leads ADD COLUMN notes TEXT;
ALTER TABLE leads ADD COLUMN draft_text TEXT;               -- bot reply waiting for the coach (Draft mode)
ALTER TABLE leads ADD COLUMN paused_until INTEGER;          -- coach replied: bot is quiet until this time (epoch ms)
ALTER TABLE clients ADD COLUMN birthday TEXT;               -- YYYY-MM-DD
ALTER TABLE clients ADD COLUMN sex TEXT;
ALTER TABLE clients ADD COLUMN emergency_contact TEXT;
ALTER TABLE clients ADD COLUMN source TEXT;
ALTER TABLE clients ADD COLUMN status TEXT DEFAULT 'active'; -- active | inactive
ALTER TABLE clients ADD COLUMN consent INTEGER DEFAULT 0;    -- privacy consent (RA 10173)
ALTER TABLE clients ADD COLUMN injuries TEXT;
ALTER TABLE clients ADD COLUMN conditions TEXT;
ALTER TABLE clients ADD COLUMN medications TEXT;
ALTER TABLE clients ADD COLUMN alert TEXT;                   -- shown in red on the profile
ALTER TABLE clients ADD COLUMN next_checkin TEXT;            -- YYYY-MM-DD Manila; "check-in due" when reached
CREATE TABLE IF NOT EXISTS checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL, day TEXT NOT NULL,             -- YYYY-MM-DD Manila
  weight REAL, body_fat REAL, waist REAL, notes TEXT, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_checkins_client ON checkins(client_id, day);
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, category TEXT, qty REAL NOT NULL DEFAULT 0, reorder_level REAL NOT NULL DEFAULT 0,
  expiry TEXT,                                               -- YYYY-MM-DD, optional
  archived INTEGER DEFAULT 0, created_at INTEGER
);
