-- Accounts: one login email owns one family space.
CREATE TABLE users (
  email TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Each family's planner (people, tasks, check marks) as one JSON document.
CREATE TABLE families (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- One-time login links (only a hash of the token is stored).
CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Browser sessions (only a hash of the cookie value is stored).
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  family_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_email ON sessions(email);

-- Reminders and morning plans already sent, so nothing goes out twice.
CREATE TABLE sent (
  key TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

-- Daily counters for limits (AI requests, emails, login links).
CREATE TABLE usage (
  scope TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (scope, day, kind)
);
