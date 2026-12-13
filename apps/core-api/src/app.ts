import { analyticsRouter } from "./modules/analytics/analytics.controller";
import { oversightRouter } from "./modules/oversight/oversight.controller";
import { dashboardRouter } from "./modules/dashboard/dashboard.controller";
import { lmsRouter } from "./modules/lms/lms.controller";
import { classroomRouter } from "./modules/classroom/classroom.controller";
import { publicProfileRouter } from "./modules/academics/public-profile.controller";
import { requestContext } from "./middleware/request-context";
import { referenceFor, requestRecorder } from "./modules/monitoring/recorder";
import { monitoringRouter } from "./modules/monitoring/monitoring.controller";
import express, { Application, Request, Response, NextFunction } from "express";
import cors from "cors";
import { authMiddleware } from "./middleware/auth.middleware";
import { certificatePublicRouter, certificateRouter } from "./modules/certificate/certificate.controller";
import { idCardPublicRouter, idCardRouter } from "./modules/idcard/idcard.controller";
import { teacherWorkRouter } from "./modules/teacherwork/teacherwork.controller";
import { documentRouter } from "./modules/document/document.controller";
import { scholarshipRouter } from "./modules/scholarship/scholarship.controller";
import { votingRouter } from "./modules/voting/voting.controller";
import { transportPublicRouter, transportRouter } from "./modules/transport/transport.controller";
import { examinationRouter } from "./modules/examination/examination.controller";
import { integrationsRouter } from "./modules/integrations/integrations.controller";
import { rememberRoutes } from "./modules/integrations/routes-list";
import { securityRouter } from "./modules/security/security.controller";
import { healthRouter } from "./modules/health/health.controller";
import { authRouter } from "./modules/auth/auth.controller";
import { settingsPublicRouter, settingsRouter } from "./modules/settings/settings.controller";
import { institutionRouter } from "./modules/institution/institution.controller";
import { academicsRouter } from "./modules/academics/academics.controller";
import { scheduleRouter } from "./modules/schedule/schedule.controller";
import { chatRouter } from "./modules/chat/chat.controller";
import { complaintsRouter } from "./modules/complaints/complaints.controller";
import { guardiansRouter } from "./modules/guardians/guardians.controller";
import { objectionRouter } from "./modules/objection/objection.controller";
import { aiGatewayRouter } from "./modules/ai/ai.controller";
import { voiceGatewayRouter } from "./modules/voice/voice.controller";
import { hostelRouter } from "./modules/hostel/hostel.controller";
import { hostelRentRouter } from "./modules/hostel/hostel-rent.controller";
import { hostelGatewayRouter } from "./modules/hostel/hostel-gateway.controller";
import { hostelOperationsRouter } from "./modules/hostel/hostel-operations.controller";
import { hostelPublicRouter } from "./modules/hostel/hostel-public.controller";
import { erpRouter } from "./modules/erp/erp.controller";
import { identityRouter, publicIdentityRouter } from "./modules/identity/identity.controller";
import { portalRouter } from "./modules/portal/portal.controller";
import { financeRouter } from "./modules/finance/finance.controller";
import { noticeRouter } from "./modules/notice/notice.controller";
import { libraryRouter } from "./modules/library/library.controller";
import { libraryPortalRouter } from "./modules/library/library-portal.controller";
import { libraryPublicRouter } from "./modules/library/library-public.controller";
import { financePublicRouter } from "./modules/finance/finance-public.controller";
import { researchPublicRouter, researchRouter } from "./modules/research/research.controller";
import { notifyRouter } from "./modules/notifications/notify.controller";
import { importsRouter } from "./modules/imports/imports.controller";
import { reportsPublicRouter, reportsRouter } from "./modules/reports/reports.controller";
import { hrPublicRouter, hrRouter } from "./modules/hr/hr.controller";
import { inventoryRouter } from "./modules/inventory/inventory.controller";
import { assistantPublicRouter, assistantRouter } from "./modules/assistant/assistant.controller";
import { workflowRouter } from "./modules/workflow/workflow.controller";
import { applicationsRouter } from "./modules/applications/applications.controller";

export function createApp(): Application {
  const app = express();

  // Behind a reverse proxy, TRUST_PROXY (for example "1" or "loopback") lets Express read the client's
  // real IP from X-Forwarded-For. Off by default, because anyone can send that header.
  if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
  app.use(requestContext);

  // A reference for this request, sent back so a person can quote it, and the request counter.
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Correlation-Id", referenceFor(req.headers["x-correlation-id"]));
    next();
  });
  app.use(requestRecorder);

  // Middleware
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "10mb" }));

  // Base API v1 Routes
  const apiRouter = express.Router();

  // Public / Health Routes
  apiRouter.use(healthRouter);
  apiRouter.use(authRouter);
  apiRouter.use(hostelPublicRouter);
  apiRouter.use(publicIdentityRouter);
  apiRouter.use(assistantPublicRouter);
  apiRouter.use(publicProfileRouter);
  apiRouter.use(libraryPublicRouter);
  apiRouter.use(financePublicRouter);
  apiRouter.use(researchPublicRouter);
  apiRouter.use(certificatePublicRouter);
  apiRouter.use(idCardPublicRouter);
  apiRouter.use(transportPublicRouter);
  apiRouter.use(hrPublicRouter);
  apiRouter.use(reportsPublicRouter);
  apiRouter.use(settingsPublicRouter);

  // Protected Routes
  apiRouter.use(authMiddleware);
  apiRouter.use(identityRouter);
  apiRouter.use(securityRouter);
  apiRouter.use(integrationsRouter);
  apiRouter.use(examinationRouter);
  apiRouter.use(certificateRouter);
  apiRouter.use(documentRouter);
  apiRouter.use(idCardRouter);
  apiRouter.use(teacherWorkRouter);
  apiRouter.use(scholarshipRouter);
  apiRouter.use(votingRouter);
  apiRouter.use(transportRouter);
  apiRouter.use(reportsRouter);
  apiRouter.use(importsRouter);
  apiRouter.use(notifyRouter);
  apiRouter.use(portalRouter);
  apiRouter.use(settingsRouter);
  apiRouter.use(institutionRouter);
  apiRouter.use(academicsRouter);
  apiRouter.use(scheduleRouter);
  apiRouter.use(chatRouter);
  apiRouter.use(complaintsRouter);
  apiRouter.use(guardiansRouter);
  apiRouter.use(classroomRouter);
  apiRouter.use(lmsRouter);
  apiRouter.use(dashboardRouter);
  apiRouter.use(oversightRouter);
  apiRouter.use(analyticsRouter);
  apiRouter.use(monitoringRouter);
  apiRouter.use(financeRouter);
  apiRouter.use(noticeRouter);
  apiRouter.use(libraryRouter);
  apiRouter.use(libraryPortalRouter);
  apiRouter.use(researchRouter);
  apiRouter.use(hrRouter);
  apiRouter.use(inventoryRouter);
  apiRouter.use(assistantRouter);
  apiRouter.use(applicationsRouter);
  apiRouter.use(workflowRouter);
  apiRouter.use(objectionRouter);
  apiRouter.use(aiGatewayRouter);
  apiRouter.use(voiceGatewayRouter);
  apiRouter.use(hostelRouter);
  apiRouter.use(hostelRentRouter);
  apiRouter.use(hostelGatewayRouter);
  apiRouter.use(hostelOperationsRouter);
  apiRouter.use(erpRouter);

  rememberRoutes(apiRouter);
  app.use("/api/v1", apiRouter);

  // 404 Handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      statusCode: 404,
      error: `Cannot ${req.method} ${req.url}`
    });
  });

  // Global Error Handler
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    // A body that is not JSON, or is too large, is the caller's mistake, not a server fault.
    if (err?.type?.startsWith?.("entity.") && err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ success: false, statusCode: err.status, error: err.status === 413 ? "The request is too large." : "The request body is not valid JSON." });
      return;
    }
    console.error("Unhandled CERIMS server error:", err);
    res.locals.failure = err;
    // What broke inside (table names, addresses, code) is for the error log of System Monitoring.
    // The person gets a reference that finds it there.
    const reference = String(res.getHeader("X-Correlation-Id") || "");
    res.status(500).json({
      success: false,
      statusCode: 500,
      error: `Something went wrong on the server. Please try again. If it happens again, give your administrator this reference: ${reference}`,
      reference
    });
  });

  return app;
}

