import { postgresService } from "../../database/postgres";
import { handleLateSteps } from "../applications/applications-deadlines.service";
import { registerJob, runTracked } from "../monitoring/recorder";
import { runEventRules, runInvoiceRules } from "./rules.service";

// Time limits and automation rules. Late steps come first, so a rule about a late step runs in
// the same turn. institutionId limits a turn to one institution (tests use it).
export const runWorkflows = async (institutionId: string | null = null) => {
  const late = await handleLateSteps(institutionId);
  const events = await runEventRules(institutionId);
  const invoices = await runInvoiceRules(institutionId);
  return { late, events, invoices };
};

export const startWorkflowScheduler = (): void => {
  const seconds = Number(process.env.WORKFLOW_SECONDS) || 20;
  registerJob("workflows", "Workflows: time limits and automation rules", seconds);
  let running = false;
  const tick = async () => {
    if (running || !postgresService.isLive()) return;
    running = true;
    try {
      await runTracked("workflows", () => runWorkflows());
    } catch (err: any) {
      console.error("[Workflows]", err?.message);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 10_000).unref();
  setInterval(tick, seconds * 1000).unref();
  console.log(`[Workflows] Time limits and automation rules run every ${seconds}s.`);
};
