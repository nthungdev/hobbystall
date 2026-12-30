-- Ensures the staging-bot admin exists, then stores one session for it. A disabled bot stays disabled (kill
-- switch): minting fails before the transaction and only the owner re-enables it, by hand.
-- psql variables: session_hash (sha256 hex of the cookie token), ttl_days (integer).
-- Used by scripts/staging-bot-session.sh; apps/api/test/integration/staging-bot-session.test.ts runs it
-- against the app's resolveSession so the two cannot drift.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email = 'staging-bot@staging.invalid' AND disabled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'staging-bot is disabled; re-enable it by hand (Settings > Users > Reactivate) before minting';
  END IF;
END $$;

BEGIN;

INSERT INTO users (email, display_name, role)
VALUES ('staging-bot@staging.invalid', 'Staging bot', 'admin')
ON CONFLICT (email) DO UPDATE
  SET display_name = EXCLUDED.display_name, role = 'admin', google_subject = NULL, updated_at = now();

INSERT INTO sessions (id, user_id, expires_at, last_seen_at, user_agent)
SELECT :'session_hash', id, now() + make_interval(days => :ttl_days), now(), 'staging-bot'
FROM users WHERE email = 'staging-bot@staging.invalid' AND disabled_at IS NULL;

INSERT INTO audit_log (user_id, action, entity_type, entity_id, after)
SELECT id, 'staging_bot.session_minted', 'user', id::text,
  jsonb_build_object('expiresAt', now() + make_interval(days => :ttl_days), 'source', 'scripts/staging-bot-session.sh')
FROM users WHERE email = 'staging-bot@staging.invalid' AND disabled_at IS NULL;

COMMIT;
