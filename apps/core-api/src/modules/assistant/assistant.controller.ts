import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { hasPermissionKey, requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { permissionsOfUser } from "../identity/identity.service";
import { SYSTEM_ROLES } from "../identity/identity.catalog";
import { contactsService, escalationsService, publicReplyService, settingsService } from "./assistant-escalation.service";
import { performanceService, platformAssistantService, timelineService, usageService, verificationService, workspaceService } from "./assistant-insights.service";
import { leaveService } from "./assistant-leave.service";
import { ANSWER_PERMISSION, categoriesService } from "./assistant-workflow.service";
import { documentsService, knowledgeService } from "./assistant-knowledge.service";
import { Asker } from "./assistant-live.service";
import { analyticsService, askService, reviewsService } from "./assistant.service";
import { voiceCallService } from "./assistant-voice.service";

// The AI knowledge assistant (module "voice-ai"). Anyone signed in to a subscribing
// institution may ask; running it needs the module's own permissions. The assistant has no
// route that changes ERP records, only its own questions, knowledge and forwarding records.

export const assistantRouter = Router();
export const assistantPublicRouter = Router();

const tenant = (req: Request) => req.institutionId as string;
const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");

// Service-to-service calls carry no person, so they cannot ask as anyone.
const assistantUser = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role === "SERVICE_INTERNAL") {
    res.status(403).json({ success: false, statusCode: 403, error: "The assistant answers signed-in people only." });
    return;
  }
  if (!(req.user.modules || []).includes("voice-ai")) {
    res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not subscribe to the AI assistant." });
    return;
  }
  next();
};

const askerOf = (req: Request): Asker => ({
  institutionId: tenant(req),
  userId: req.user!.userId,
  role: req.user!.role,
  fullName: req.user!.fullName || req.user!.email || "",
  linkedType: req.user!.linkedType || null,
  linkedId: req.user!.linkedId || null,
  modules: req.user!.modules || [],
});

const canKnowledge = requirePermissionKey("voice-ai.manage_knowledge");
const canReview = requirePermissionKey("voice-ai.review_knowledge");
const canEscalate = requirePermissionKey("voice-ai.manage_escalations");
const canAnalytics = requirePermissionKey("voice-ai.view_analytics");
const canSeeKnowledge = requirePermissionKey("voice-ai.manage_knowledge", "voice-ai.review_knowledge");
const canManageAny = requirePermissionKey("voice-ai.manage_knowledge", "voice-ai.review_knowledge", "voice-ai.manage_escalations", "voice-ai.view_analytics",
  "voice-ai.manage_settings");
const canAnswer = requirePermissionKey(ANSWER_PERMISSION);
const canReassign = requirePermissionKey("voice-ai.reassign_questions", "voice-ai.manage_escalations");
const canSeeEscalations = requirePermissionKey("voice-ai.manage_escalations", "voice-ai.reassign_questions", "voice-ai.view_history");
const canManageLeave = requirePermissionKey("voice-ai.manage_leave");
const canVerify = requirePermissionKey("voice-ai.verify_answers");
const canTokens = requirePermissionKey("voice-ai.view_token_usage");
const canSettings = requirePermissionKey("voice-ai.manage_settings", "voice-ai.manage_escalations");
const canSeeCategories = requirePermissionKey("voice-ai.manage_escalations", "voice-ai.reassign_questions", "voice-ai.review_knowledge",
  "voice-ai.view_analytics", "voice-ai.manage_leave", "voice-ai.view_history", ANSWER_PERMISSION);

assistantRouter.use("/assistant", assistantUser);

// Asking
assistantRouter.post("/assistant/ask", route(async (req, res) => send(res, 201, await askService.ask(askerOf(req), req.body))));
assistantRouter.get("/assistant/questions/mine", route(async (req, res) => send(res, 200, await askService.history(askerOf(req)))));
assistantRouter.post("/assistant/questions/:id/feedback", route(async (req, res) => send(res, 200, await askService.feedback(askerOf(req), req.params.id, req.body))));

// Website voice calls: the same assistant, by speaking. Speech runs in voice-api.
assistantRouter.get("/assistant/voice/status", route(async (_req, res) => send(res, 200, await voiceCallService.status())));
assistantRouter.post("/assistant/voice/calls", route(async (req, res) => send(res, 201, await voiceCallService.start(askerOf(req)))));
assistantRouter.get("/assistant/voice/calls/mine", route(async (req, res) => send(res, 200, await voiceCallService.mine(askerOf(req)))));
assistantRouter.get("/assistant/voice/calls/mine/:id", route(async (req, res) =>
  send(res, 200, await voiceCallService.transcript(tenant(req), req.params.id, req.user!.userId))));
assistantRouter.post("/assistant/voice/calls/:id/turn", route(async (req, res) => send(res, 200, await voiceCallService.turn(askerOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/voice/calls/:id/end", route(async (req, res) => send(res, 200, await voiceCallService.end(askerOf(req), req.params.id))));

// The responsible person's workspace: questions forwarded to them, their answers and leave.
assistantRouter.get("/assistant/workspace", canAnswer, route(async (req, res) => send(res, 200, await workspaceService.overview(actorOf(req)))));
assistantRouter.get("/assistant/assigned", canAnswer, route(async (req, res) => send(res, 200, await escalationsService.assignedTo(tenant(req), req.user!.userId))));
assistantRouter.get("/assistant/assigned/:id", canAnswer, route(async (req, res) => send(res, 200, await escalationsService.assignedDetail(actorOf(req), req.params.id))));
assistantRouter.post("/assistant/assigned/:id/start", canAnswer, route(async (req, res) => send(res, 200, await escalationsService.start(actorOf(req), req.params.id))));
assistantRouter.post("/assistant/assigned/:id/answer", canAnswer, route(async (req, res) =>
  send(res, 200, await escalationsService.answerInPanel(actorOf(req), req.params.id, req.body, false))));
assistantRouter.put("/assistant/assigned/:id/answer", canAnswer, route(async (req, res) => send(res, 200, await escalationsService.editAnswer(actorOf(req), req.params.id, req.body))));

// The private timeline of one question: whoever held it, or those allowed to see every question.
assistantRouter.get("/assistant/escalations/:id/timeline", route(async (req, res) => send(res, 200, await timelineService.get(actorOf(req), req.params.id))));

// Leave of responsible persons
assistantRouter.get("/assistant/leaves/mine", canAnswer, route(async (req, res) => send(res, 200, await leaveService.mine(actorOf(req)))));
assistantRouter.post("/assistant/leaves", canAnswer, route(async (req, res) => send(res, 201, await leaveService.apply(actorOf(req), req.body))));
assistantRouter.post("/assistant/leaves/:id/cancel", canAnswer, route(async (req, res) => send(res, 200, await leaveService.cancel(actorOf(req), req.params.id))));
assistantRouter.get("/assistant/leaves", canManageLeave, route(async (req, res) =>
  send(res, 200, await leaveService.list(tenant(req), { status: query(req, "status") || undefined, userId: query(req, "userId") || undefined }))));
assistantRouter.get("/assistant/leaves/:id", route(async (req, res) => {
  const leave = await leaveService.get(tenant(req), req.params.id);
  if (!hasPermissionKey(req, "voice-ai.manage_leave") && leave.userId !== req.user!.userId) {
    res.status(404).json({ success: false, statusCode: 404, error: "Leave application not found." });
    return;
  }
  send(res, 200, leave);
}));
assistantRouter.get("/assistant/leaves/:id/document", route(async (req, res) =>
  send(res, 200, await leaveService.document(actorOf(req), req.params.id, hasPermissionKey(req, "voice-ai.manage_leave")))));
assistantRouter.post("/assistant/leaves/:id/approve", canManageLeave, route(async (req, res) => send(res, 200, await leaveService.approve(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/leaves/:id/reject", canManageLeave, route(async (req, res) => send(res, 200, await leaveService.reject(actorOf(req), req.params.id, req.body))));

// Internal check of AI answers (never shown to the person who asked)
assistantRouter.get("/assistant/verifications", canVerify, route(async (req, res) => send(res, 200, await verificationService.list(tenant(req), {
  verdict: query(req, "verdict"), search: query(req, "search"), from: query(req, "from") || undefined, to: query(req, "to") || undefined,
}))));
assistantRouter.post("/assistant/questions/:id/verify", canVerify, route(async (req, res) => send(res, 200, await verificationService.verify(actorOf(req), req.params.id, req.body))));

// Team performance and token usage
const filtersOf = (req: Request) => ({
  from: query(req, "from") || undefined, to: query(req, "to") || undefined, role: query(req, "role") || undefined, userId: query(req, "userId") || undefined,
  categoryId: query(req, "categoryId") || undefined, stage: query(req, "stage") || undefined, operation: query(req, "operation") || undefined,
});
assistantRouter.get("/assistant/performance", canAnalytics, route(async (req, res) => send(res, 200, await performanceService.summary(tenant(req), filtersOf(req)))));
assistantRouter.get("/assistant/usage", canTokens, route(async (req, res) => send(res, 200, await usageService.summary(tenant(req), filtersOf(req)))));

// Question categories
assistantRouter.get("/assistant/categories", canSeeCategories, route(async (req, res) => send(res, 200, await categoriesService.list(tenant(req)))));
assistantRouter.post("/assistant/categories", canEscalate, route(async (req, res) => send(res, 201, await categoriesService.save(actorOf(req), null, req.body))));
assistantRouter.put("/assistant/categories/:id", canEscalate, route(async (req, res) => send(res, 200, await categoriesService.save(actorOf(req), req.params.id, req.body))));
assistantRouter.delete("/assistant/categories/:id", canEscalate, route(async (req, res) => send(res, 200, await categoriesService.remove(actorOf(req), req.params.id))));

// Overview
assistantRouter.get("/assistant/status", canManageAny, route(async (_req, res) => send(res, 200, await analyticsService.status())));
assistantRouter.get("/assistant/analytics", canAnalytics, route(async (req, res) => send(res, 200, await analyticsService.summary(tenant(req)))));
assistantRouter.get("/assistant/questions", canAnalytics, route(async (req, res) =>
  send(res, 200, await askService.all(tenant(req), { status: query(req, "status") || undefined, kind: query(req, "kind") || undefined, search: query(req, "search") || undefined }))));

// Every voice call with its transcript
assistantRouter.get("/assistant/voice/calls", canAnalytics, route(async (req, res) => send(res, 200, await voiceCallService.all(tenant(req)))));
assistantRouter.get("/assistant/voice/calls/:id", canAnalytics, route(async (req, res) => send(res, 200, await voiceCallService.transcript(tenant(req), req.params.id))));

// Documents
assistantRouter.get("/assistant/documents", canSeeKnowledge, route(async (req, res) => send(res, 200, await documentsService.list(tenant(req)))));
assistantRouter.post("/assistant/documents", canKnowledge, route(async (req, res) => send(res, 201, await documentsService.upload(actorOf(req), req.body))));
assistantRouter.get("/assistant/documents/:id", canSeeKnowledge, route(async (req, res) => send(res, 200, await documentsService.get(tenant(req), req.params.id))));
assistantRouter.get("/assistant/documents/:id/preview", canSeeKnowledge, route(async (req, res) => send(res, 200, await documentsService.preview(tenant(req), req.params.id))));
assistantRouter.put("/assistant/documents/:id", canKnowledge, route(async (req, res) => send(res, 200, await documentsService.replace(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/documents/:id/retry", canKnowledge, route(async (req, res) => send(res, 200, await documentsService.retry(actorOf(req), req.params.id))));
assistantRouter.delete("/assistant/documents/:id", canKnowledge, route(async (req, res) => send(res, 200, await documentsService.remove(actorOf(req), req.params.id))));

// Approved knowledge
assistantRouter.get("/assistant/knowledge", canSeeKnowledge, route(async (req, res) => send(res, 200, await knowledgeService.list(tenant(req), query(req, "status") || "ACTIVE"))));
assistantRouter.post("/assistant/knowledge", canReview, route(async (req, res) => send(res, 201, await reviewsService.addDirect(actorOf(req), req.body))));
assistantRouter.post("/assistant/knowledge/:id/retire", canReview, route(async (req, res) => send(res, 200, await knowledgeService.retire(actorOf(req), req.params.id))));

// Review
assistantRouter.get("/assistant/reviews", canReview, route(async (req, res) => send(res, 200, await reviewsService.list(tenant(req), query(req, "status") || "PENDING"))));
assistantRouter.get("/assistant/reviews/:id", canReview, route(async (req, res) => send(res, 200, await reviewsService.get(tenant(req), req.params.id))));
assistantRouter.put("/assistant/reviews/:id", canReview, route(async (req, res) => send(res, 200, await reviewsService.update(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/reviews/:id/approve", canReview, route(async (req, res) => send(res, 200, await reviewsService.approve(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/reviews/:id/reject", canReview, route(async (req, res) => send(res, 200, await reviewsService.reject(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/reviews/:id/correction", canReview, route(async (req, res) =>
  send(res, 200, await reviewsService.requestCorrection(actorOf(req), req.params.id, req.body))));

// Forwarded questions
assistantRouter.get("/assistant/escalations", canSeeEscalations, route(async (req, res) => send(res, 200, await escalationsService.list(tenant(req), {
  status: query(req, "status"), stage: query(req, "stage") || undefined, categoryId: query(req, "categoryId") || undefined, userId: query(req, "userId") || undefined,
}))));
assistantRouter.get("/assistant/escalations/:id", canSeeEscalations, route(async (req, res) => send(res, 200, await escalationsService.get(tenant(req), req.params.id))));
assistantRouter.post("/assistant/escalations/:id/reassign", canReassign, route(async (req, res) => send(res, 200, await escalationsService.reassign(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/escalations/:id/answer", canEscalate, route(async (req, res) =>
  send(res, 200, await escalationsService.answerInPanel(actorOf(req), req.params.id, req.body, true))));
assistantRouter.post("/assistant/escalations/:id/resend", canReassign, route(async (req, res) => send(res, 200, await escalationsService.resend(actorOf(req), req.params.id, req.body))));
assistantRouter.post("/assistant/escalations/:id/close", canEscalate, route(async (req, res) => send(res, 200, await escalationsService.close(actorOf(req), req.params.id, req.body))));

// Responsible persons and settings
assistantRouter.get("/assistant/contacts", canSeeCategories, route(async (req, res) => send(res, 200, await contactsService.list(tenant(req)))));
assistantRouter.post("/assistant/contacts/users", canEscalate, route(async (req, res) => send(res, 201, await contactsService.addUsers(actorOf(req), req.body))));
// The institution's roles (from Role & Permission Management) with how many active people hold each.
assistantRouter.get("/assistant/roles", canEscalate, route(async (req, res) => {
  const counts = new Map<string, number>((await postgresService.query(
    "SELECT role, COUNT(*)::int AS n FROM erp_users WHERE institution_id = $1 AND status = 'ACTIVE' GROUP BY role", [tenant(req)])).rows.map((row: any) => [row.role, row.n]));
  const custom = (await postgresService.query("SELECT id, name, description FROM erp_roles WHERE institution_id = $1 ORDER BY name", [tenant(req)])).rows;
  const hidden = new Set(["SUPER_ADMIN", "STUDENT", "GUARDIAN", "NOT_SYSTEM_USER"]);
  const system = Object.entries(SYSTEM_ROLES).filter(([id]) => !hidden.has(id)).map(([id, role]) => ({ id, name: role.name, description: role.description, builtIn: true }));
  send(res, 200, [...system, ...custom.map((row: any) => ({ id: row.id, name: row.name, description: row.description, builtIn: false }))]
    .map((role) => ({ ...role, activeUsers: counts.get(role.id) || 0 })));
}));
assistantRouter.post("/assistant/contacts", canEscalate, route(async (req, res) => send(res, 201, await contactsService.save(actorOf(req), null, req.body))));
assistantRouter.put("/assistant/contacts/:id", canEscalate, route(async (req, res) => send(res, 200, await contactsService.save(actorOf(req), req.params.id, req.body))));
assistantRouter.delete("/assistant/contacts/:id", canEscalate, route(async (req, res) => send(res, 200, await contactsService.remove(actorOf(req), req.params.id))));
// Active staff, optionally of some roles, each with whether they may answer forwarded questions.
assistantRouter.get("/assistant/staff", canEscalate, route(async (req, res) => {
  const roles = query(req, "roles").split(",").map((item) => item.trim()).filter(Boolean);
  const { rows } = await postgresService.query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.role, COALESCE(r.name, u.role) AS role_name,
       EXISTS (SELECT 1 FROM ai_contacts c WHERE c.institution_id = u.institution_id AND c.user_id = u.id) AS is_responsible
     FROM erp_users u LEFT JOIN erp_roles r ON r.id = u.role AND r.institution_id = u.institution_id
     WHERE u.institution_id = $1 AND u.status = 'ACTIVE' AND u.role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER')
       AND ($2 = '' OR u.full_name ILIKE '%' || $2 || '%' OR u.email ILIKE '%' || $2 || '%') AND (cardinality($3::text[]) = 0 OR u.role = ANY($3))
     ORDER BY u.full_name LIMIT 100`,
    [tenant(req), query(req, "search"), roles]
  );
  const list = [];
  for (const row of rows) {
    const permissions = await permissionsOfUser(tenant(req), row.id);
    list.push({ id: row.id, name: row.full_name, email: row.email || "", phone: row.phone || "", role: row.role, roleName: SYSTEM_ROLES[row.role]?.name || row.role_name,
      canAnswer: Boolean(permissions?.includes(ANSWER_PERMISSION)), isResponsible: row.is_responsible });
  }
  send(res, 200, list);
}));
assistantRouter.get("/assistant/settings", canManageAny, route(async (req, res) => send(res, 200, await settingsService.get(tenant(req)))));
assistantRouter.put("/assistant/settings", canSettings, route(async (req, res) => send(res, 200, await settingsService.save(actorOf(req), req.body))));

// What the signed-in person may do here, for the panel's menus.
assistantRouter.get("/assistant/me", route(async (req, res) => send(res, 200, {
  canManageKnowledge: hasPermissionKey(req, "voice-ai.manage_knowledge"),
  canReview: hasPermissionKey(req, "voice-ai.review_knowledge"),
  canEscalate: hasPermissionKey(req, "voice-ai.manage_escalations"),
  canAnalytics: hasPermissionKey(req, "voice-ai.view_analytics"),
  canAnswer: hasPermissionKey(req, ANSWER_PERMISSION),
  canReassign: hasPermissionKey(req, "voice-ai.reassign_questions", "voice-ai.manage_escalations"),
  canViewHistory: hasPermissionKey(req, "voice-ai.view_history"),
  canManageLeave: hasPermissionKey(req, "voice-ai.manage_leave"),
  canVerify: hasPermissionKey(req, "voice-ai.verify_answers"),
  canViewTokens: hasPermissionKey(req, "voice-ai.view_token_usage"),
  canManageSettings: hasPermissionKey(req, "voice-ai.manage_settings", "voice-ai.manage_escalations"),
})));

// ---- Platform owner: how each institution uses the service, without its content -----------

assistantRouter.get("/platform/assistant", route(async (req, res) => {
  if (req.user?.role !== "SUPER_ADMIN") {
    res.status(403).json({ success: false, statusCode: 403, error: "Only the platform's super admin can do this." });
    return;
  }
  send(res, 200, await platformAssistantService.summary({ from: query(req, "from") || undefined, to: query(req, "to") || undefined }));
}));

// ---- The responsible person's private answer link (no sign-in) ---------------------------

const replies = new Map<string, number[]>();
const limitReplies = (req: Request, res: Response, next: NextFunction) => {
  const key = req.ip || "unknown";
  const now = Date.now();
  const hits = (replies.get(key) || []).filter((at) => now - at < 60_000);
  if (hits.length >= 30) {
    res.status(429).json({ success: false, statusCode: 429, error: "Too many requests. Try again in a minute." });
    return;
  }
  hits.push(now);
  replies.set(key, hits);
  next();
};

assistantPublicRouter.get("/public/assistant/answer/:token", limitReplies, route(async (req, res) => send(res, 200, await publicReplyService.view(req.params.token))));
assistantPublicRouter.post("/public/assistant/answer/:token", limitReplies, route(async (req, res) => send(res, 200, await publicReplyService.answer(req.params.token, req.body))));
