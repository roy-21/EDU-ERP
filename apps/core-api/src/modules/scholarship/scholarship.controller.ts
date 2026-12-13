import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { portalUser, subjectOf } from "../portal/portal.controller";
import { awardsService } from "./awards.service";
import { programsService, sponsorsService } from "./scholarship.service";

// Module 11. Applications themselves are decided in Applications (application.process_scholarships).
export const scholarshipRouter = Router();
const read = requirePermissionKey("scholarship.read");
const create = requirePermissionKey("scholarship.create");
const update = requirePermissionKey("scholarship.update");
const approve = requirePermissionKey("scholarship.approve");
const pay = requirePermissionKey("scholarship.manage_payments");
const inst = (req: Request) => req.institutionId as string;
const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const enabled = (req: Request, res: Response, next: NextFunction) =>
  req.user?.modules.includes("scholarship") ? next() : void res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use the scholarship module." });

scholarshipRouter.get("/scholarships/summary", read, route(async (req, res) => send(res, 200, await programsService.summary(inst(req)))));
scholarshipRouter.get("/scholarships/programs", read, route(async (req, res) => send(res, 200, await programsService.list(inst(req)))));
scholarshipRouter.post("/scholarships/programs", create, route(async (req, res) => send(res, 201, await programsService.save(actorOf(req), null, req.body))));
scholarshipRouter.put("/scholarships/programs/:id", update, route(async (req, res) => send(res, 200, await programsService.save(actorOf(req), req.params.id, req.body))));
scholarshipRouter.delete("/scholarships/programs/:id", requirePermissionKey("scholarship.delete"), route(async (req, res) => send(res, 200, await programsService.remove(actorOf(req), req.params.id))));
scholarshipRouter.get("/scholarships/programs/:id/candidates", read, route(async (req, res) => send(res, 200, await programsService.candidates(inst(req), req.params.id, { studyId: word(req.query.studyId), search: word(req.query.search) }))));
scholarshipRouter.post("/scholarships/programs/:id/awards", approve, route(async (req, res) => send(res, 201, await programsService.award(actorOf(req), req.params.id, req.body))));
scholarshipRouter.get("/scholarships/applications", read, route(async (req, res) => send(res, 200, await programsService.applications(inst(req), { programId: word(req.query.programId), status: word(req.query.status), search: word(req.query.search) }))));

scholarshipRouter.get("/scholarships/awards", read, route(async (req, res) => send(res, 200, await awardsService.list(inst(req), { status: word(req.query.status), programId: word(req.query.programId), search: word(req.query.search) }))));
scholarshipRouter.post("/scholarships/awards/:id/end", approve, route(async (req, res) => send(res, 200, await awardsService.end(actorOf(req), req.params.id, req.body))));
scholarshipRouter.get("/scholarships/payments", read, route(async (req, res) => send(res, 200, await awardsService.payments(inst(req), { status: word(req.query.status), search: word(req.query.search), from: word(req.query.from), to: word(req.query.to) }))));
scholarshipRouter.post("/scholarships/payments/pay", pay, route(async (req, res) => send(res, 200, await awardsService.pay(actorOf(req), req.body))));
scholarshipRouter.post("/scholarships/payments/:id/undo", pay, route(async (req, res) => send(res, 200, await awardsService.undo(actorOf(req), req.params.id, req.body))));

scholarshipRouter.get("/scholarships/sponsors", read, route(async (req, res) => send(res, 200, await sponsorsService.list(inst(req)))));
scholarshipRouter.post("/scholarships/sponsors", create, route(async (req, res) => send(res, 201, await sponsorsService.save(actorOf(req), null, req.body))));
scholarshipRouter.get("/scholarships/sponsors/:id", read, route(async (req, res) => send(res, 200, await sponsorsService.get(inst(req), req.params.id))));
scholarshipRouter.put("/scholarships/sponsors/:id", update, route(async (req, res) => send(res, 200, await sponsorsService.save(actorOf(req), req.params.id, req.body))));
scholarshipRouter.post("/scholarships/sponsors/:id/funds", pay, route(async (req, res) => send(res, 201, await sponsorsService.addFund(actorOf(req), req.params.id, req.body))));
scholarshipRouter.post("/scholarships/sponsors/:id/funds/:fundId/cancel", pay, route(async (req, res) => send(res, 200, await sponsorsService.cancelFund(actorOf(req), req.params.id, req.params.fundId, req.body))));

scholarshipRouter.get("/portal/scholarships", portalUser, enabled, route(async (req, res) => {
  const studentNo = await subjectOf(req);
  const { rows: [student] } = await postgresService.query("SELECT id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [inst(req), studentNo]);
  send(res, 200, { open: student ? await programsService.open(inst(req), studentNo) : [], awards: student ? await awardsService.ofStudent(inst(req), student.id) : [], mayApply: req.user!.modules.includes("application") });
}));
