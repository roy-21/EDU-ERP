import { postgresService } from "../../database/postgres";
import { INSTANCE } from "../monitoring/monitoring.sampler";
import { registerJob, runTracked } from "../monitoring/recorder";
import { backupService, settingsNow } from "./backup.service";

const EVERY_SECONDS = 600;

// Looks every ten minutes whether today's copy of the database is due, and makes it.
export const startBackupScheduler = (): void => {
  const { enabled, at, folder } = settingsNow();
  const forgotten = backupService.forgetStopped(INSTANCE).catch((err) => console.error("[Backup]", err?.message));
  if (!enabled) {
    console.warn("[Backup] Daily database backups are switched off (BACKUP_ENABLED=false).");
    return;
  }
  registerJob("database-backup", "Database: daily backup", EVERY_SECONDS);
  let running = false;
  const tick = async () => {
    if (running || !postgresService.isLive()) return;
    running = true;
    try {
      await forgotten;
      await runTracked("database-backup", async () => {
        if (!(await backupService.isDue())) return;
        const started = await backupService.begin("DAILY", INSTANCE);
        if (!started) return;
        await started.done;
        console.log("[Backup] Today's database backup is made and checked.");
      });
    } catch (err: any) {
      console.error("[Backup]", err?.message);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, EVERY_SECONDS * 1000).unref();
  console.log(`[Backup] The whole database is backed up every day at ${at} (Dhaka) to ${folder}.`);
};
