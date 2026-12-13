import { registerJob, runTracked } from "../monitoring/recorder";
import { postgresService } from "../../database/postgres";
import { assignWaiting, retryDueEscalations } from "./assistant-escalation.service";
import { applyLeaves } from "./assistant-leave.service";
import { backfillEmbeddings, processNextDocument, refreshChunkTerms } from "./assistant-knowledge.service";

// Background work: reading queued documents, retrying forwarded questions that failed to send,
// starting and ending leave of responsible persons on its dates, and giving waiting questions to
// a person as soon as one is available. Each claims its rows in the database (row locks, SKIP
// LOCKED, an advisory lock for assignment), so several API instances can run this safely.
// Shown on the assistant's status panel, so a stuck background job is noticed.
export const schedulerHealth = { lastRunAt: null as string | null, lastOkAt: null as string | null, lastError: "", lastErrorAt: null as string | null, runs: 0, intervalSeconds: 0 };

export const startAssistantScheduler = (): void => {
  const seconds = Number(process.env.ASSISTANT_JOB_INTERVAL_SECONDS) || 30;
  schedulerHealth.intervalSeconds = seconds;
  registerJob("assistant", "Assistant: documents, forwarded questions and leave", seconds);
  const tick = async () => {
    if (!postgresService.isLive()) return;
    schedulerHealth.lastRunAt = new Date().toISOString();
    schedulerHealth.runs += 1;
    try {
      await runTracked("assistant", async () => {
        for (let index = 0; index < 10 && (await processNextDocument()); index += 1);
        for (let index = 0; index < 10 && (await refreshChunkTerms()) > 0; index += 1);
        await retryDueEscalations();
        await applyLeaves();
        await assignWaiting();
        for (let index = 0; index < 5 && (await backfillEmbeddings()) > 0; index += 1);
      });
      schedulerHealth.lastOkAt = new Date().toISOString();
    } catch (err: any) {
      schedulerHealth.lastError = String(err.message || err).slice(0, 500);
      schedulerHealth.lastErrorAt = new Date().toISOString();
      console.error("[Assistant Scheduler]", err.message);
    }
  };
  setTimeout(tick, 5_000).unref();
  setInterval(tick, seconds * 1000).unref();
  console.log(`[Assistant Scheduler] Documents, forwarded questions and leave are checked every ${seconds}s.`);
};
