-- Email + password login. Format: pbkdf2$<iterations>$<salt hex>$<hash hex>. NULL until the person sets one by email link.
ALTER TABLE users ADD COLUMN password_hash TEXT;
