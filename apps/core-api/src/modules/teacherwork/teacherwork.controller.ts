import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { fail, myTeacherId } from "../academics/academics.common";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { studentOnly } from "../portal/portal.controller";
import { feedbackService } from "./feedback.service";
import { workloadService } from "./workload.service";

// Teachers' workload and students' feedback about teaching (Teacher Management).
export const teacherWorkRouter = Router();
const inst = (req: Request) => req.institutionId as string;
const load = requirePermissionKey("teacher.view_workload");
const feedback = requirePermissionKey("teacher.manage_feedback");
const moduleOn = (req: Request, res: Response, next: NextFunction) =>
  req.user?.modules.includes("teacher") ? next() : void res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use Teacher Management." });
const me = async (req: Request) => (await myTeacherId(req)) || fail(404, "This account is not linked to a teacher record.");

teacherWorkRouter.get("/teacher-work/mine", moduleOn, route(async (req, res) => {
  const teacherId = await me(req);
  send(res, 200, { load: await workloadService.one(inst(req), teacherId), feedback: await feedbackService.ofTeacher(inst(req), teacherId) });
}));
teacherWorkRouter.get("/teacher-work", load, route(async (req, res) => send(res, 200, await workloadService.list(inst(req)))));
teacherWorkRouter.put("/teacher-work/limits", load, route(async (req, res) => send(res, 200, await workloadService.saveLimits(actorOf(req), req.body))));
teacherWorkRouter.get("/teacher-work/:id", load, route(async (req, res) => send(res, 200, await workloadService.one(inst(req), req.params.id))));

teacherWorkRouter.get("/teacher-feedback", feedback, route(async (req, res) => send(res, 200, await feedbackService.list(inst(req)))));
teacherWorkRouter.post("/teacher-feedback", feedback, route(async (req, res) => send(res, 201, await feedbackService.start(actorOf(req), req.body))));
teacherWorkRouter.get("/teacher-feedback/:id", feedback, route(async (req, res) => send(res, 200, await feedbackService.round(inst(req), req.params.id))));
teacherWorkRouter.get("/teacher-feedback/:id/classes/:classId", feedback, route(async (req, res) => send(res, 200, await feedbackService.classResult(inst(req), req.params.id, req.params.classId))));
teacherWorkRouter.post("/teacher-feedback/:id/close", feedback, route(async (req, res) => send(res, 200, await feedbackService.close(actorOf(req), req.params.id))));
teacherWorkRouter.post("/teacher-feedback/:id/share", feedback, route(async (req, res) => send(res, 200, await feedbackService.share(actorOf(req), req.params.id))));
teacherWorkRouter.post("/teacher-feedback/:id/comments/:paperId", feedback, route(async (req, res) => send(res, 200, await feedbackService.hide(actorOf(req), req.params.id, req.params.paperId, req.body))));

// Only the student answers; a guardian does not.
teacherWorkRouter.get("/portal/feedback", studentOnly, moduleOn, route(async (req, res) => send(res, 200, await feedbackService.waiting(inst(req), req.user!.linkedId as string))));
teacherWorkRouter.post("/portal/feedback", studentOnly, moduleOn, route(async (req, res) => send(res, 201, await feedbackService.answer(inst(req), req.user!.linkedId as string, req.body))));
