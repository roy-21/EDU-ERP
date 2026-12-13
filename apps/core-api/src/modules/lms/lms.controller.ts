import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { newId, route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { fail, myTeacherId } from "../academics/academics.common";
import { CLASS_SELECT, classLabel, sectionLabel, Viewer } from "../classroom/classroom.service";
import { portalUser, studentOnly, subjectOf } from "../portal/portal.controller";
import { assignmentOf, assignmentsService, myAssignmentsService, rubricsService } from "./assignments.service";
import { gradebookService } from "./gradebook.service";
import { canManageLms, managedClass, seenClass } from "./lms.common";
import { bankService, myQuizzesService, quizzesService } from "./quizzes.service";

// Module 7 routes. Staff under /lms; students (and, read-only, guardians) under /portal/lms.
// AI work is queued here and done by ai-api through core-api's worker; the browser never calls ai-api.
export const lmsRouter = Router();

const viewerOf = async (req: Request): Promise<Viewer> => {
  const actor = actorOf(req);
  return { ...actor, name: req.user?.fullName || actor.email, teacherId: await myTeacherId(req) };
};
const staff = requirePermissionKey("lms.read", "lms.manage_all", "lms.view_all");
const at = (handler: (v: Viewer, req: Request) => Promise<unknown>, status = 200) =>
  route(async (req, res) => send(res, status, await handler(await viewerOf(req), req)));

// The classes this person runs or may see, with how much work each has.
const classOf = (v: Viewer, row: any) => ({
  id: row.id, label: classLabel(row), section: sectionLabel(row), teacher: row.teacher_name || "", current: row.is_current, canManage: canManageLms(v, row),
});
lmsRouter.get("/lms/classes", staff, at(async (v) => {
  const all = v.permissions.includes("lms.manage_all") || v.permissions.includes("lms.view_all");
  if (!all && !v.teacherId) return [];
  const { rows } = await postgresService.query(
    `SELECT cls.*, (SELECT COUNT(*) FROM lms_assignments a WHERE a.class_id = cls.id) AS assignments, (SELECT COUNT(*) FROM lms_quizzes z WHERE z.class_id = cls.id) AS quizzes
     FROM (${CLASS_SELECT}) cls WHERE cls.institution_id = $1 AND ($2::boolean OR cls.teacher_id = $3)
     ORDER BY cls.is_current DESC, cls.course_code, cls.section_name LIMIT 1000`, [v.institutionId, all, v.teacherId || ""]);
  return rows.map((row: any) => ({ ...classOf(v, row), assignments: Number(row.assignments), quizzes: Number(row.quizzes) }));
}));
lmsRouter.get("/lms/classes/:classId", staff, at(async (v, req) => classOf(v, await seenClass(postgresService, v, req.params.classId))));

lmsRouter.get("/lms/overview", staff, at(async (v) => ({ assignments: await assignmentsService.everywhere(v), quizzes: await quizzesService.everywhere(v) })));

// Assignments
lmsRouter.get("/lms/classes/:classId/assignments", staff, at((v, req) => assignmentsService.forClass(v, req.params.classId)));
lmsRouter.post("/lms/classes/:classId/assignments", staff, at((v, req) => assignmentsService.save(v, req.params.classId, req.body), 201));
lmsRouter.get("/lms/assignments/:id", staff, at((v, req) => assignmentsService.get(v, req.params.id)));
lmsRouter.put("/lms/assignments/:id", staff, at(async (v, req) => {
  const assignment = await assignmentOf(postgresService, v.institutionId, req.params.id);
  return assignmentsService.save(v, assignment.class_id, req.body, req.params.id);
}));
lmsRouter.delete("/lms/assignments/:id", staff, at((v, req) => assignmentsService.remove(v, req.params.id)));
lmsRouter.get("/lms/assignments/:id/file", staff, at((v, req) => assignmentsService.attachment(v.institutionId, req.params.id, v)));
lmsRouter.post("/lms/assignments/:id/return-all", staff, at((v, req) => assignmentsService.returnAll(v, req.params.id)));
lmsRouter.post("/lms/assignments/:id/students/:studentId/extension", staff, at((v, req) => assignmentsService.extend(v, req.params.id, req.params.studentId, req.body)));
lmsRouter.post("/lms/assignments/:id/students/:studentId/paper", staff, at((v, req) => assignmentsService.paperReceived(v, req.params.id, req.params.studentId, req.body)));
lmsRouter.put("/lms/submissions/:id/grade", staff, at((v, req) => assignmentsService.grade(v, req.params.id, req.body)));
lmsRouter.get("/lms/submission-files/:id", staff, at((v, req) => assignmentsService.submissionFile(v, req.params.id)));

// AI: a similarity check of an assignment, or a feedback draft for one submission.
lmsRouter.post("/lms/assignments/:id/similarity", staff, at(async (v, req) => {
  const assignment = await assignmentOf(postgresService, v.institutionId, req.params.id);
  await managedClass(postgresService, v, assignment.class_id);
  const pending = (await postgresService.query("SELECT 1 FROM lms_ai_jobs WHERE target_id = $1 AND kind = 'SIMILARITY' AND status = 'PENDING'", [assignment.id])).rows[0];
  if (!pending) {
    await postgresService.query("INSERT INTO lms_ai_jobs (id, institution_id, kind, target_id, created_by) VALUES ($1, $2, 'SIMILARITY', $3, $4)", [newId(), v.institutionId, assignment.id, v.email]);
    await postgresService.query("UPDATE lms_assignments SET similarity_status = 'PENDING' WHERE id = $1", [assignment.id]);
  }
  return assignmentsService.get(v, assignment.id);
}));
lmsRouter.post("/lms/submissions/:id/ai-feedback", staff, at(async (v, req) => {
  const { rows } = await postgresService.query(
    "SELECT s.id, s.assignment_id, a.class_id, a.submission_type FROM lms_submissions s JOIN lms_assignments a ON a.id = s.assignment_id WHERE s.id = $1 AND s.institution_id = $2",
    [req.params.id, v.institutionId]);
  if (!rows[0]) fail(404, "Submission not found.");
  await managedClass(postgresService, v, rows[0].class_id);
  if (rows[0].submission_type === "PAPER") fail(400, "Work handed in on paper has no text for the AI to read.");
  const pending = (await postgresService.query("SELECT 1 FROM lms_ai_jobs WHERE target_id = $1 AND kind = 'FEEDBACK' AND status = 'PENDING'", [rows[0].id])).rows[0];
  if (!pending) {
    await postgresService.query("INSERT INTO lms_ai_jobs (id, institution_id, kind, target_id, created_by) VALUES ($1, $2, 'FEEDBACK', $3, $4)", [newId(), v.institutionId, rows[0].id, v.email]);
    await postgresService.query("UPDATE lms_submissions SET ai_status = 'PENDING' WHERE id = $1", [rows[0].id]);
  }
  return assignmentsService.get(v, rows[0].assignment_id);
}));

// Rubrics
lmsRouter.get("/lms/rubrics", staff, at((v) => rubricsService.list(v)));
lmsRouter.post("/lms/rubrics", staff, at((v, req) => rubricsService.save(v, req.body), 201));
lmsRouter.put("/lms/rubrics/:id", staff, at((v, req) => rubricsService.save(v, req.body, req.params.id)));
lmsRouter.delete("/lms/rubrics/:id", staff, at((v, req) => rubricsService.archive(v, req.params.id)));

// Question bank
lmsRouter.get("/lms/bank", staff, at((v) => bankService.courses(v)));
lmsRouter.get("/lms/bank/:courseId", staff, at((v, req) => bankService.list(v, req.params.courseId, {
  status: typeof req.query.status === "string" ? req.query.status : "", search: typeof req.query.search === "string" ? req.query.search : "",
})));
lmsRouter.post("/lms/bank/:courseId/questions", staff, at((v, req) => bankService.save(v, req.params.courseId, req.body), 201));
lmsRouter.put("/lms/bank/:courseId/questions/:id", staff, at((v, req) => bankService.save(v, req.params.courseId, req.body, req.params.id)));
lmsRouter.post("/lms/questions/:id/status", staff, at((v, req) => bankService.setStatus(v, req.params.id, req.body?.status)));
lmsRouter.post("/lms/bank/:courseId/generate", staff, at((v, req) => bankService.generate(v, req.params.courseId, req.body), 201));

// Quizzes
lmsRouter.get("/lms/classes/:classId/quizzes", staff, at((v, req) => quizzesService.forClass(v, req.params.classId)));
lmsRouter.post("/lms/classes/:classId/quizzes", staff, at((v, req) => quizzesService.save(v, req.params.classId, req.body), 201));
lmsRouter.get("/lms/quizzes/:id", staff, at((v, req) => quizzesService.get(v, req.params.id)));
lmsRouter.put("/lms/quizzes/:id", staff, at(async (v, req) => {
  const { rows } = await postgresService.query("SELECT class_id FROM lms_quizzes WHERE id = $1 AND institution_id = $2", [req.params.id, v.institutionId]);
  if (!rows[0]) fail(404, "Quiz not found.");
  return quizzesService.save(v, rows[0].class_id, req.body, req.params.id);
}));
lmsRouter.delete("/lms/quizzes/:id", staff, at((v, req) => quizzesService.remove(v, req.params.id)));
lmsRouter.get("/lms/quizzes/:id/analysis", staff, at((v, req) => quizzesService.analysis(v, req.params.id)));
lmsRouter.put("/lms/attempts/:id/marks", staff, at((v, req) => quizzesService.mark(v, req.params.id, req.body)));

// Gradebook
lmsRouter.get("/lms/classes/:classId/gradebook", staff, at((v, req) => gradebookService.get(v, req.params.classId)));
lmsRouter.post("/lms/classes/:classId/gradebook/send", staff, at((v, req) => gradebookService.sendToMarkSheet(v, req.params.classId, req.body)));

// ---- Students and guardians ------------------------------------------------------------------

const lmsOn = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.modules.includes("lms")) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use assignments and quizzes." });
};
const portal = [portalUser, lmsOn];
const inst = (req: Request) => req.institutionId as string;

lmsRouter.get("/portal/lms/assignments", ...portal, route(async (req, res) => send(res, 200, await myAssignmentsService.list(inst(req), await subjectOf(req)))));
lmsRouter.get("/portal/lms/assignments/:id", ...portal, route(async (req, res) => send(res, 200, await myAssignmentsService.get(inst(req), await subjectOf(req), req.params.id))));
lmsRouter.get("/portal/lms/assignments/:id/file", ...portal, route(async (req, res) => send(res, 200, await myAssignmentsService.attachment(inst(req), await subjectOf(req), req.params.id))));
lmsRouter.post("/portal/lms/assignments/:id/submission", ...portal, studentOnly, route(async (req, res) => send(res, 201, await myAssignmentsService.submit(inst(req), await subjectOf(req), req.params.id, req.body))));
lmsRouter.get("/portal/lms/files/:id", ...portal, route(async (req, res) => send(res, 200, await myAssignmentsService.file(inst(req), await subjectOf(req), req.params.id))));
lmsRouter.get("/portal/lms/quizzes", ...portal, route(async (req, res) => send(res, 200, await myQuizzesService.list(inst(req), await subjectOf(req)))));
lmsRouter.get("/portal/lms/quizzes/:id", ...portal, route(async (req, res) => send(res, 200, await myQuizzesService.get(inst(req), await subjectOf(req), req.params.id))));
lmsRouter.post("/portal/lms/quizzes/:id/start", ...portal, studentOnly, route(async (req, res) => send(res, 201, await myQuizzesService.start(inst(req), await subjectOf(req), req.params.id))));
lmsRouter.put("/portal/lms/attempts/:id", ...portal, studentOnly, route(async (req, res) => send(res, 200, await myQuizzesService.save(inst(req), await subjectOf(req), req.params.id, req.body, false))));
lmsRouter.post("/portal/lms/attempts/:id/submit", ...portal, studentOnly, route(async (req, res) => send(res, 200, await myQuizzesService.save(inst(req), await subjectOf(req), req.params.id, req.body, true))));
