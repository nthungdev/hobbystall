-- Disables the staging-bot user and deletes its sessions. It stays disabled until the owner reactivates it by hand.
BEGIN;
DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = 'staging-bot@staging.invalid');
UPDATE users SET disabled_at = now(), updated_at = now() WHERE email = 'staging-bot@staging.invalid' AND disabled_at IS NULL;
INSERT INTO audit_log (user_id, action, entity_type, entity_id, after)
SELECT id, 'staging_bot.disabled', 'user', id::text, jsonb_build_object('source', 'scripts/staging-bot-session.sh')
FROM users WHERE email = 'staging-bot@staging.invalid';
COMMIT;
