-- Deletes every session of the staging-bot user and records how many were removed.
WITH bot AS (SELECT id FROM users WHERE email = 'staging-bot@staging.invalid'),
gone AS (DELETE FROM sessions s USING bot WHERE s.user_id = bot.id RETURNING s.id)
INSERT INTO audit_log (user_id, action, entity_type, entity_id, after)
SELECT bot.id, 'staging_bot.sessions_revoked', 'user', bot.id::text,
  jsonb_build_object('count', (SELECT count(*) FROM gone), 'source', 'scripts/staging-bot-session.sh')
FROM bot;
