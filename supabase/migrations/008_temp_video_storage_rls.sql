-- =========================================================================
-- Migration 008: Private Temporary Video Storage & Strict Candidate RLS
-- =========================================================================
-- PURPOSE:
--   Adds private, non-public temporary storage infrastructure for optional
--   Video Interview Intelligence post-interview analysis.
--   Zero changes to existing candidate tables, feedback_reports, or historical rows.
--
-- IMPORTANT SAFETY NOTES FOR INFRASTRUCTURE REVIEW:
--   1. Private bucket (`public = false`): NO public URLs are allowed.
--   2. Strict file size cap (`26214400` bytes = 25 MB) and MIME allowlist (`video/webm`, `video/mp4`).
--   3. All policies scope access to `(storage.foldername(name))[1] = auth.uid()::text`.
--   4. Temporary recordings are immediately deleted and verified after processing;
--      any abandoned uploads older than 15 minutes can be swept by scheduled cleanup.
-- =========================================================================

-- 1. Create private bucket if it does not already exist
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'interview-videos-temp',
  'interview-videos-temp',
  false,
  26214400,
  ARRAY['video/webm', 'video/mp4']::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Strict RLS policies on storage.objects scoped to authenticated candidate folder
DROP POLICY IF EXISTS "Temp video insert own folder" ON storage.objects;
CREATE POLICY "Temp video insert own folder"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'interview-videos-temp'
  AND auth.uid() IS NOT NULL
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Temp video select own folder" ON storage.objects;
CREATE POLICY "Temp video select own folder"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'interview-videos-temp'
  AND auth.uid() IS NOT NULL
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Temp video delete own folder" ON storage.objects;
CREATE POLICY "Temp video delete own folder"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'interview-videos-temp'
  AND auth.uid() IS NOT NULL
  AND (storage.foldername(name))[1] = auth.uid()::text
);

-- NOTE: Temporary video cleanup is performed exclusively via the Supabase Storage API
-- `remove()` method in server-side code (never via direct SQL queries against `storage.objects`,
-- which would leave orphaned storage blobs):
--   1. Immediate cleanup + verification after analysis in `/api/video/analyze`
--   2. Independent scheduled cleanup (>= 15 minutes old) via `POST /api/video/cleanup`
--      (protected by server-side CRON_SECRET) or `node scripts/cleanup-expired-temp-videos.mjs`
--   3. Migration 008 does NOT modify or delete existing buckets (e.g. `academy-videos`)
--      or existing storage objects/policies.
