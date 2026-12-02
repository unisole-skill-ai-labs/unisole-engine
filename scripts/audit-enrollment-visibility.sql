-- READ-ONLY audit script: never modifies data, never outputs names, emails, or phone numbers.
-- Lists counts per reason and anonymized user/enrollment IDs where admin/access/Courses visibility can diverge.

WITH normalized_users AS (
  SELECT
    id,
    RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\D', '', 'g'), 10) AS phone10
  FROM users
  WHERE phone IS NOT NULL AND REGEXP_REPLACE(phone, '\D', '', 'g') <> ''
),
dup_phones AS (
  SELECT phone10
  FROM normalized_users
  WHERE LENGTH(phone10) = 10
  GROUP BY phone10
  HAVING COUNT(*) > 1
),
reasons AS (
  -- 1. Non-ACTIVE enrollments (visible in admin student drawer, excluded from student Courses & access)
  SELECT
    'NON_ACTIVE_STATUS_' || e.status::text AS reason,
    LEFT(MD5(e.user_id::text), 12) AS anon_user_id,
    LEFT(MD5(e.id::text), 12) AS anon_enrollment_id
  FROM enrollments e
  WHERE e.status <> 'ACTIVE'

  UNION ALL

  -- 2. Duplicate user rows for the same normalized 10-digit phone where at least one row has an ACTIVE enrollment
  SELECT
    'DUPLICATE_PHONE_USER_ROW' AS reason,
    LEFT(MD5(nu.id::text), 12) AS anon_user_id,
    LEFT(MD5(e.id::text), 12) AS anon_enrollment_id
  FROM normalized_users nu
  JOIN dup_phones dp ON dp.phone10 = nu.phone10
  JOIN enrollments e ON e.user_id = nu.id AND e.status = 'ACTIVE'

  UNION ALL

  -- 3. ACTIVE enrollments whose item_id/pathway_id has no matching row in pathways or courses
  SELECT
    'UNRESOLVED_PATHWAY_OR_COURSE_REF' AS reason,
    LEFT(MD5(e.user_id::text), 12) AS anon_user_id,
    LEFT(MD5(e.id::text), 12) AS anon_enrollment_id
  FROM enrollments e
  LEFT JOIN pathways p
    ON e.pathway_id::text = p.id::text OR e.item_id::text = p.id::text
    OR e.pathway_id::text = p.slug::text OR e.item_id::text = p.slug::text
  LEFT JOIN courses c
    ON e.item_id::text = c.id::text OR e.pathway_id::text = c.id::text
    OR e.item_id::text = c.slug::text
  WHERE e.status = 'ACTIVE' AND p.id IS NULL AND c.id IS NULL
)
SELECT
  reason,
  COUNT(*) AS affected_count,
  ARRAY_AGG(anon_user_id ORDER BY anon_user_id) AS anonymized_user_ids
FROM reasons
GROUP BY reason
ORDER BY affected_count DESC, reason;
