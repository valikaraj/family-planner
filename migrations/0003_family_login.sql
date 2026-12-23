-- Log in with a family name + family password (no email needed).
ALTER TABLE families ADD COLUMN handle TEXT;
ALTER TABLE families ADD COLUMN password_hash TEXT;
CREATE UNIQUE INDEX families_handle ON families(handle);
-- sessions.email and login_tokens.email now hold the family id.
