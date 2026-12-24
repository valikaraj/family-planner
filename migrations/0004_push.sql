-- Phones and computers that turned notifications on. Each belongs to one login session, so logging a device out stops its notifications.
CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  sid_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX push_subs_family ON push_subs(family_id, person_id);
