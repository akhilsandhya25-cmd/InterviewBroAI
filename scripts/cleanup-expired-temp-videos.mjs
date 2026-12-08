/**
 * Independent Scheduled Temporary Video Cleanup Job
 *
 * Uses Supabase Storage API (`list` pagination + batched `remove()`) exclusively via
 * server-side credentials (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) to sweep
 * abandoned temporary recordings older than 15 minutes from `interview-videos-temp`.
 *
 * Usage (scheduled cron / CI / background runner every 15 minutes):
 *   node scripts/cleanup-expired-temp-videos.mjs
 */
import dotenv from 'dotenv';
import path from 'path';
import { runScheduledExpiredVideoCleanup } from '../api/_lib/videoAnalysis.js';

dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

const maxAgeMinutes = Number(process.env.TEMP_VIDEO_MAX_AGE_MINUTES || 15);
const batchSize = Number(process.env.TEMP_VIDEO_CLEANUP_BATCH_SIZE || 50);
const pageSize = Number(process.env.TEMP_VIDEO_CLEANUP_PAGE_SIZE || 100);

async function main() {
  const result = await runScheduledExpiredVideoCleanup({
    maxAgeMinutes: Number.isFinite(maxAgeMinutes) && maxAgeMinutes >= 5 ? maxAgeMinutes : 15,
    batchSize: Number.isFinite(batchSize) && batchSize > 0 ? Math.min(100, batchSize) : 50,
    pageSize: Number.isFinite(pageSize) && pageSize > 0 ? Math.min(200, pageSize) : 100
  });

  if (!result.ok && result.error === 'SERVICE_ROLE_KEY_MISSING') {
    console.error('[Video Cleanup Job] Missing server-side SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
  }

  console.log('[Video Cleanup Job] Completed:', JSON.stringify({
    ok: result.ok,
    bucket: result.bucket,
    inspected: result.inspected,
    expiredFound: result.expiredFound,
    recentSkipped: result.recentSkipped,
    cleanedCount: result.cleanedCount,
    verifiedCount: result.verifiedCount,
    retriedCount: result.retriedCount,
    failedCount: Array.isArray(result.failedPaths) ? result.failedPaths.length : 0
  }));

  if (Array.isArray(result.failedPaths) && result.failedPaths.length > 0) {
    console.error('[Video Cleanup Job] Failed deletions (will retry on next run):', result.failedPaths);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[Video Cleanup Job] Unhandled failure:', err);
  process.exit(1);
});
