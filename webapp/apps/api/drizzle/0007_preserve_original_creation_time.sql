WITH RECURSIVE original_creation AS (
  SELECT id, created_at
  FROM transactions
  WHERE replaces_id IS NULL
  UNION ALL
  SELECT replacement.id, original_creation.created_at
  FROM transactions AS replacement
  INNER JOIN original_creation ON replacement.replaces_id = original_creation.id
)
UPDATE transactions
SET created_at = original_creation.created_at
FROM original_creation
WHERE transactions.id = original_creation.id
  AND transactions.created_at IS DISTINCT FROM original_creation.created_at;
