import { registerJob, runTracked } from "../monitoring/recorder";
import { postgresService } from "../../database/postgres";
import { STATS_MAX_AGE_MS, refreshStats } from "./oversight-dashboard.service";

// Keeps the totals of every institution linked with an authority fresh, a batch at a time, so the
// national dashboard reads kept figures instead of counting records while someone waits. Test
// institutions ("test-...") are left to the tests that made them.
const BATCH = Number(process.env.STATS_BATCH || 50);

export const refreshStaleStats = async (limit = BATCH) => {
  const { rows } = await postgresService.query(
    `SELECT DISTINCT l.institution_id, s.computed_at FROM erp_authority_links l LEFT JOIN inst_stats s ON s.institution_id = l.institution_id
     WHERE l.status = 'ACTIVE' AND l.institution_id NOT LIKE 'test-%'
       AND (s.computed_at IS NULL OR s.computed_at < NOW() - ($1::bigint * INTERVAL '1 millisecond'))
     ORDER BY s.computed_at NULLS FIRST LIMIT $2`, [Math.round(STATS_MAX_AGE_MS * 0.8), limit]);
  for (const row of rows) await refreshStats(row.institution_id);
  return rows.length;
};

let busy = false;
export const startStatsScheduler = () => {
  const minutes = Number(process.env.STATS_REFRESH_MINUTES || 30);
  if (minutes <= 0) return;
  registerJob("linked-totals", "Totals of linked institutions", minutes * 60);
  setInterval(async () => {
    if (busy || !postgresService.isLive()) return;
    busy = true;
    try {
      await runTracked("linked-totals", () => refreshStaleStats());
    } catch (err: any) {
      console.warn("[Stats]", err.message);
    } finally {
      busy = false;
    }
  }, minutes * 60_000).unref();
  console.log(`[Stats] Linked institutions' totals are kept fresh every ${minutes} min.`);
};
