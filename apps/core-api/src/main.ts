import { startStatsScheduler } from "./modules/oversight/stats.scheduler";
import { startLibraryScheduler } from "./modules/library/library.scheduler";
import { startLmsScheduler } from "./modules/lms/lms-worker.service";
import { startClassroomScheduler } from "./modules/classroom/classroom-ai.service";
import { startRecording } from "./modules/monitoring/recorder";
import { startWorkflowScheduler } from "./modules/workflow/workflow.scheduler";
import { startBackupScheduler } from "./modules/backup/backup.scheduler";
import { startHrScheduler } from "./modules/hr/hr-career.service";
import { startMonitoring } from "./modules/monitoring/monitoring.sampler";
import { createApp } from "./app";
import { attachRealtime } from "./realtime/realtime";
import { config } from "./config/environment";
import { postgresService } from "./database/postgres";
import { validateEmailConfig } from "./modules/hostel/hostel-email.service";
import { hasEncryptionKey } from "./modules/hostel/hostel-secrets";
import { startHostelScheduler } from "./modules/hostel/hostel.scheduler";
import { startInventoryScheduler } from "./modules/inventory/inventory-alerts.service";
import { startAssistantScheduler } from "./modules/assistant/assistant.scheduler";
import { startApplicationsScheduler } from "./modules/applications/applications-notify.service";
import { startAbsenceEmailScheduler } from "./modules/notifications/absence-email.service";
import { startMessageScheduler } from "./modules/notifications/messages.service";
import { startAlertScheduler } from "./modules/notifications/alerts.service";
import { startFinanceScheduler } from "./modules/finance/finance-online.service";

async function bootstrap() {
  // Initialize Production PostgreSQL Database Connection
  await postgresService.initialize();

  const app = createApp();

  if (postgresService.isLive()) {
    startRecording();
    startHostelScheduler();
    startInventoryScheduler();
    startAssistantScheduler();
    startApplicationsScheduler();
    startWorkflowScheduler();
    startAbsenceEmailScheduler();
    startFinanceScheduler();
    startClassroomScheduler();
    startLmsScheduler();
    startStatsScheduler();
    startLibraryScheduler();
    startBackupScheduler();
    startHrScheduler();
    startMessageScheduler();
    startAlertScheduler();
    // After the schedulers, so it knows every job that is switched on.
    startMonitoring();
    await validateEmailConfig();
    if (!hasEncryptionKey()) {
      console.warn("[Hostel Payment] HOSTEL_SECRET_KEY is not set. bKash credentials cannot be saved.");
    }
  }

  const server = app.listen(config.port, () => {
    console.log(`=================================================`);
    console.log(`🚀 CERIMS core-api running on port ${config.port}`);
    console.log(`   Database Mode: ${postgresService.isLive() ? "PostgreSQL 16 (Live)" : "High-Availability Resilient Store"}`);
    console.log(`   Health Check:  http://localhost:${config.port}/api/v1/health`);
    console.log(`   Live updates:  ws://localhost:${config.port}/api/v1/ws`);
    console.log(`   Environment:   ${config.nodeEnv}`);
    console.log(`=================================================`);
  });
  // Live notifications and chat over WebSocket, on the same port.
  attachRealtime(server);
}

bootstrap().catch((err) => {
  console.error("Fatal startup error in the CERIMS core-api:", err);
  process.exit(1);
});
