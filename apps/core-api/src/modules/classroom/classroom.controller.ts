import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { fail, myTeacherId } from "../academics/academics.common";
import { portalUser, studentOnly, subjectOf } from "../portal/portal.controller";
import { aiStatus } from "./classroom-ai.service";
import {
  classOfThread, classroomService, discussionService, learningService, Poster, posterFromViewer, studentInClass, Viewer,
} from "./classroom.service";
import { postgresService } from "../../database/postgres";

// Module 8 routes. Staff (teachers and those who manage classroom content) under /classroom;
// students and guardians under /portal/classroom. AI work goes through core-api to ai-api; the
// browser never talks to ai-api.
export const classroomRouter = Router();

const viewerOf = async (req: Request): Promise<Viewer> => {
  const actor = actorOf(req);
  return { ...actor, name: req.user?.fullName || actor.email, teacherId: await myTeacherId(req) };
};

const staff = requirePermissionKey("classroom.read", "classroom.manage_content", "classroom.moderate", "classroom.view_analytics");

classroomRouter.get("/classroom/ai-status", staff, route(async (_req, res) => send(res, 200, await aiStatus())));
classroomRouter.get("/classroom/classes", staff, route(async (req, res) => send(res, 200, await classroomService.classes(await viewerOf(req)))));
classroomRouter.get("/classroom/classes/:id", staff, route(async (req, res) => send(res, 200, await classroomService.get(await viewerOf(req), req.params.id))));
classroomRouter.post("/classroom/classes/:id/units", staff, route(async (req, res) => send(res, 201, await classroomService.saveUnit(await viewerOf(req), req.params.id, req.body))));
classroomRouter.put("/classroom/classes/:id/shares", staff, route(async (req, res) => send(res, 200, await classroomService.share(await viewerOf(req), req.params.id, req.body))));
classroomRouter.get("/classroom/classes/:id/progress", staff, route(async (req, res) => send(res, 200, await classroomService.progress(await viewerOf(req), req.params.id))));
classroomRouter.get("/classroom/classes/:id/analytics", staff, route(async (req, res) => send(res, 200, await classroomService.analytics(await viewerOf(req), req.params.id))));
classroomRouter.get("/classroom/classes/:id/ai-questions", staff, route(async (req, res) => send(res, 200, await classroomService.aiQuestions(await viewerOf(req), req.params.id))));
classroomRouter.get("/classroom/classes/:id/practice", staff, route(async (req, res) => send(res, 200, await classroomService.practiceSets(await viewerOf(req), req.params.id))));
classroomRouter.post("/classroom/classes/:id/practice", staff, route(async (req, res) => send(res, 201, await classroomService.requestPractice(await viewerOf(req), req.params.id, req.body))));
classroomRouter.put("/classroom/practice/:id", staff, route(async (req, res) => send(res, 200, await classroomService.savePractice(await viewerOf(req), req.params.id, req.body))));
classroomRouter.delete("/classroom/practice/:id", staff, route(async (req, res) => send(res, 200, await classroomService.removePractice(await viewerOf(req), req.params.id))));

classroomRouter.put("/classroom/units/:id", staff, route(async (req, res) => {
  const v = await viewerOf(req);
  const { rows } = await postgresService.query("SELECT class_id FROM cls_units WHERE id = $1 AND institution_id = $2", [req.params.id, v.institutionId]);
  if (!rows[0]) fail(404, "Unit not found.");
  send(res, 200, await classroomService.saveUnit(v, rows[0].class_id, req.body, req.params.id));
}));
classroomRouter.delete("/classroom/units/:id", staff, route(async (req, res) => send(res, 200, await classroomService.removeUnit(await viewerOf(req), req.params.id))));
classroomRouter.post("/classroom/units/:id/items", staff, route(async (req, res) => send(res, 201, await classroomService.saveItem(await viewerOf(req), req.params.id, req.body))));

classroomRouter.put("/classroom/items/:id", staff, route(async (req, res) => {
  const v = await viewerOf(req);
  const { rows } = await postgresService.query("SELECT unit_id FROM cls_items WHERE id = $1 AND institution_id = $2", [req.params.id, v.institutionId]);
  if (!rows[0]) fail(404, "Lesson not found.");
  send(res, 200, await classroomService.saveItem(v, rows[0].unit_id, req.body, req.params.id));
}));
classroomRouter.delete("/classroom/items/:id", staff, route(async (req, res) => send(res, 200, await classroomService.removeItem(await viewerOf(req), req.params.id))));
classroomRouter.get("/classroom/items/:id/file", staff, route(async (req, res) => send(res, 200, await classroomService.file(req.institutionId as string, req.params.id))));
classroomRouter.post("/classroom/items/:id/ai-read", staff, route(async (req, res) => send(res, 200, await classroomService.requestIndex(await viewerOf(req), req.params.id))));
classroomRouter.post("/classroom/items/:id/summary", staff, route(async (req, res) => send(res, 200, await classroomService.requestSummary(await viewerOf(req), req.params.id))));
classroomRouter.put("/classroom/items/:id/summary", staff, route(async (req, res) => send(res, 200, await classroomService.saveSummary(await viewerOf(req), req.params.id, req.body))));

// Discussion, for the class's teacher and moderators.
classroomRouter.get("/classroom/classes/:id/threads", staff, route(async (req, res) => {
  send(res, 200, await discussionService.list(await posterFromViewer(await viewerOf(req), req.params.id), req.params.id));
}));
classroomRouter.post("/classroom/classes/:id/threads", staff, route(async (req, res) => {
  const poster = await posterFromViewer(await viewerOf(req), req.params.id);
  const id = await discussionService.start(poster, req.params.id, req.body);
  send(res, 201, await discussionService.get(poster, id));
}));
const staffPoster = async (req: Request) => {
  const v = await viewerOf(req);
  return posterFromViewer(v, await classOfThread(v.institutionId, req.params.id));
};
classroomRouter.get("/classroom/threads/:id", staff, route(async (req, res) => send(res, 200, await discussionService.get(await staffPoster(req), req.params.id))));
classroomRouter.post("/classroom/threads/:id/replies", staff, route(async (req, res) => send(res, 201, await discussionService.reply(await staffPoster(req), req.params.id, req.body))));
classroomRouter.put("/classroom/threads/:id", staff, route(async (req, res) => send(res, 200, await discussionService.update(await staffPoster(req), req.params.id, req.body))));

// ---- Students and guardians ----------------------------------------------------------------------

const classroomOn = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.modules.includes("classroom")) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use the Digital Classroom." });
};
const portal = [portalUser, classroomOn];
const studentPoster = (req: Request): Poster => ({
  institutionId: req.institutionId as string, userId: req.user!.userId, name: req.user!.fullName || req.user!.username || "Student", role: "STUDENT", moderator: false,
});
// The thread's class must be one of the student's (or the ward's) classes.
const inThreadClass = async (req: Request) => {
  const classId = await classOfThread(req.institutionId as string, req.params.id);
  await studentInClass(postgresService, req.institutionId as string, await subjectOf(req), classId);
};

classroomRouter.get("/portal/classroom", ...portal, route(async (req, res) => send(res, 200, await learningService.myClasses(req.institutionId as string, await subjectOf(req)))));
classroomRouter.get("/portal/classroom/classes/:id", ...portal, route(async (req, res) => send(res, 200, await learningService.classView(req.institutionId as string, await subjectOf(req), req.params.id))));
classroomRouter.get("/portal/classroom/items/:id/file", ...portal, route(async (req, res) => send(res, 200, await learningService.file(req.institutionId as string, await subjectOf(req), req.params.id))));
classroomRouter.post("/portal/classroom/items/:id/open", ...portal, studentOnly, route(async (req, res) => send(res, 200, await learningService.mark(req.institutionId as string, await subjectOf(req), req.params.id, null))));
classroomRouter.post("/portal/classroom/items/:id/done", ...portal, studentOnly, route(async (req, res) => send(res, 200, await learningService.mark(req.institutionId as string, await subjectOf(req), req.params.id, req.body?.done !== false))));
classroomRouter.post("/portal/classroom/practice/:id/attempts", ...portal, studentOnly, route(async (req, res) => send(res, 201, await learningService.attempt(req.institutionId as string, await subjectOf(req), req.params.id, req.body))));

classroomRouter.get("/portal/classroom/classes/:id/questions", ...portal, studentOnly, route(async (req, res) => {
  await studentInClass(postgresService, req.institutionId as string, await subjectOf(req), req.params.id);
  send(res, 200, await learningService.myQuestions(req.institutionId as string, req.user!.userId, req.params.id));
}));
classroomRouter.post("/portal/classroom/classes/:id/questions", ...portal, studentOnly, route(async (req, res) => {
  send(res, 201, await learningService.ask(req.institutionId as string, { userId: req.user!.userId, name: req.user!.fullName || "Student" }, await subjectOf(req), req.params.id, req.body));
}));
classroomRouter.get("/portal/classroom/questions/:id", ...portal, studentOnly, route(async (req, res) => send(res, 200, await learningService.question(req.institutionId as string, req.user!.userId, req.params.id))));
classroomRouter.post("/portal/classroom/questions/:id/rating", ...portal, studentOnly, route(async (req, res) => send(res, 200, await learningService.rate(req.institutionId as string, req.user!.userId, req.params.id, req.body?.helpful === true))));

classroomRouter.get("/portal/classroom/classes/:id/threads", ...portal, route(async (req, res) => {
  await studentInClass(postgresService, req.institutionId as string, await subjectOf(req), req.params.id);
  send(res, 200, await discussionService.list(studentPoster(req), req.params.id));
}));
classroomRouter.post("/portal/classroom/classes/:id/threads", ...portal, studentOnly, route(async (req, res) => {
  await studentInClass(postgresService, req.institutionId as string, await subjectOf(req), req.params.id);
  const id = await discussionService.start(studentPoster(req), req.params.id, req.body);
  send(res, 201, await discussionService.get(studentPoster(req), id));
}));
classroomRouter.get("/portal/classroom/threads/:id", ...portal, route(async (req, res) => {
  await inThreadClass(req);
  send(res, 200, await discussionService.get(studentPoster(req), req.params.id));
}));
classroomRouter.post("/portal/classroom/threads/:id/replies", ...portal, studentOnly, route(async (req, res) => {
  await inThreadClass(req);
  send(res, 201, await discussionService.reply(studentPoster(req), req.params.id, req.body));
}));
classroomRouter.put("/portal/classroom/threads/:id", ...portal, studentOnly, route(async (req, res) => {
  await inThreadClass(req);
  send(res, 200, await discussionService.update(studentPoster(req), req.params.id, req.body));
}));
