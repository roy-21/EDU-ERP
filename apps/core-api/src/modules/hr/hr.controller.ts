import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { has, todayBd } from "../academics/academics.common";
import { perMinute } from "../../middleware/rate-limit";
import { sendBinary } from "../library/library.controller";
import { staffAttendanceService } from "./hr-attendance.service";
import { careerService } from "./hr-career.service";
import { recruitService } from "./hr-recruit.service";
import { reviewsService } from "./hr-review.service";
import { employeesService, leaveService, myPerson, payrollService } from "./hr.service";

// The careers page of an institution: open posts, applying, and a candidate's own application.
export const hrPublicRouter = Router();
hrPublicRouter.get("/public/jobs/application/:token", perMinute(30), route(async (req, res) => send(res, 200, await recruitService.publicState(req.params.token))));
hrPublicRouter.delete("/public/jobs/application/:token", perMinute(10), route(async (req, res) => send(res, 200, await recruitService.publicWithdraw(req.params.token))));
hrPublicRouter.get("/public/jobs/:code", perMinute(60), route(async (req, res) => send(res, 200, await recruitService.publicList(req.params.code))));
hrPublicRouter.post("/public/jobs/:code/:id", perMinute(5), route(async (req, res) => send(res, 201, await recruitService.publicApply(req.params.code, req.params.id, req.body))));

export const hrRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const tenant = (req: Request) => req.institutionId as string;

const canRead = requirePermissionKey("hr.read");
const notLinked = (res: Response): void => {
  res.status(404).json({ success: false, statusCode: 404, error: "This account is not linked to an employee record." });
};

// ---- Self service: a teacher or staff account's own leave and payslips ----------------

hrRouter.get("/hr/me", route(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return notLinked(res);
  const [balances, requests, payslips] = await Promise.all([
    leaveService.balances(tenant(req), me.type, me.id, Number(todayBd().slice(0, 4))),
    leaveService.list(tenant(req), { personType: me.type, personId: me.id }),
    payrollService.mine(tenant(req), me.type, me.id),
  ]);
  send(res, 200, { employee: me, balances, requests, payslips });
}));

hrRouter.post("/hr/me/leave", route(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return notLinked(res);
  send(res, 201, await leaveService.apply(actorOf(req), me.type, me.id, req.body));
}));

hrRouter.post("/hr/me/leave/:id/cancel", route(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return notLinked(res);
  send(res, 200, await leaveService.cancel(actorOf(req), req.params.id, { type: me.type, id: me.id }, false));
}));

hrRouter.get("/hr/me/attendance", route(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return notLinked(res);
  send(res, 200, await staffAttendanceService.mine(tenant(req), me, query(req, "month"), req.ip || ""));
}));
hrRouter.post("/hr/me/attendance", route(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return notLinked(res);
  send(res, 200, await staffAttendanceService.sign(actorOf(req), me, req.ip || ""));
}));
hrRouter.get("/hr/me/career", route(async (req, res) => {
  const me = await myPerson(req);
  if (!me) return notLinked(res);
  send(res, 200, (await careerService.list(tenant(req), { status: "DONE", personType: me.type, personId: me.id })).map(({ reason, proposedBy, decidedBy, decisionNote, ...change }: any) => change));
}));

// Reviews: about me, and the ones I must write. A reviewer needs no HR permission, only the assignment.
const reviewer = (req: Request, res: Response, next: NextFunction) =>
  ["STUDENT", "GUARDIAN"].includes(req.user?.role || "") || !req.user?.modules.includes("hr") ? void res.status(403).json({ success: false, statusCode: 403, error: "You do not have permission to see reviews." }) : next();
hrRouter.get("/hr/me/reviews", reviewer, route(async (req, res) => send(res, 200, await reviewsService.mine(tenant(req), actorOf(req).userId, await myPerson(req)))));
hrRouter.get("/hr/reviews/:id", reviewer, route(async (req, res) => send(res, 200, await reviewsService.get(tenant(req), req.params.id, { userId: actorOf(req).userId, me: await myPerson(req), hr: has(req, "hr.read") }))));
hrRouter.post("/hr/reviews/:id/self", reviewer, route(async (req, res) => send(res, 200, await reviewsService.self(actorOf(req), req.params.id, await myPerson(req), req.body))));
hrRouter.post("/hr/reviews/:id/finish", reviewer, route(async (req, res) => send(res, 200, await reviewsService.finish(actorOf(req), req.params.id, { me: await myPerson(req), hr: has(req, "hr.approve") }, req.body))));
hrRouter.post("/hr/reviews/:id/seen", reviewer, route(async (req, res) => send(res, 200, await reviewsService.seen(actorOf(req), req.params.id, await myPerson(req), req.body))));

// Anyone signed in may see the leave types, so they can apply.
hrRouter.get("/hr/leave-types", route(async (req, res) => send(res, 200, await leaveService.types(tenant(req)))));

// ---- HR office ---------------------------------------------------------------------

hrRouter.get("/hr/employees", canRead, route(async (req, res) => {
  send(res, 200, await employeesService.list(tenant(req), { search: query(req, "search"), personType: query(req, "personType"), status: query(req, "status") }));
}));
hrRouter.post("/hr/staff", requirePermissionKey("hr.create"), route(async (req, res) => send(res, 201, await employeesService.createStaff(actorOf(req), req.body))));
hrRouter.put("/hr/staff/:id", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await employeesService.updateStaff(actorOf(req), req.params.id, req.body))));
hrRouter.delete("/hr/staff/:id", requirePermissionKey("hr.delete"), route(async (req, res) => send(res, 200, await employeesService.removeStaff(actorOf(req), req.params.id))));
hrRouter.put("/hr/salaries/:type/:id", requirePermissionKey("hr.update"), route(async (req, res) => {
  send(res, 200, await employeesService.setSalary(actorOf(req), req.params.type, req.params.id, req.body));
}));

hrRouter.post("/hr/leave-types", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 201, await leaveService.saveType(actorOf(req), null, req.body))));
hrRouter.put("/hr/leave-types/:id", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await leaveService.saveType(actorOf(req), req.params.id, req.body))));
hrRouter.delete("/hr/leave-types/:id", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await leaveService.removeType(actorOf(req), req.params.id))));

hrRouter.get("/hr/leave", canRead, route(async (req, res) => {
  send(res, 200, await leaveService.list(tenant(req), { status: query(req, "status"), personType: query(req, "personType"), personId: query(req, "personId") }));
}));
hrRouter.get("/hr/leave/balances/:type/:id", canRead, route(async (req, res) => {
  send(res, 200, await leaveService.balances(tenant(req), req.params.type, req.params.id, Number(query(req, "year")) || Number(todayBd().slice(0, 4))));
}));
// HR records leave on someone's behalf, for example a phoned-in sick day.
hrRouter.post("/hr/leave", requirePermissionKey("hr.create"), route(async (req, res) => {
  send(res, 201, await leaveService.apply(actorOf(req), req.body?.personType, req.body?.personId, req.body));
}));
hrRouter.post("/hr/leave/:id/decide", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 200, await leaveService.decide(actorOf(req), req.params.id, req.body))));
hrRouter.post("/hr/leave/:id/cancel", requirePermissionKey("hr.update"), route(async (req, res) => {
  send(res, 200, await leaveService.cancel(actorOf(req), req.params.id, null, has(req, "hr.update")));
}));

hrRouter.get("/hr/payroll", canRead, route(async (req, res) => send(res, 200, await payrollService.list(tenant(req)))));
hrRouter.get("/hr/payroll/:id", canRead, route(async (req, res) => send(res, 200, await payrollService.get(tenant(req), req.params.id))));
hrRouter.post("/hr/payroll", requirePermissionKey("hr.create"), route(async (req, res) => send(res, 201, await payrollService.generate(actorOf(req), req.body))));
hrRouter.post("/hr/payroll/:id/approve", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 200, await payrollService.advance(actorOf(req), req.params.id, "APPROVED"))));
hrRouter.post("/hr/payroll/:id/paid", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 200, await payrollService.advance(actorOf(req), req.params.id, "PAID"))));
hrRouter.delete("/hr/payroll/:id", requirePermissionKey("hr.delete"), route(async (req, res) => send(res, 200, await payrollService.removeDraft(actorOf(req), req.params.id))));

// ---- Attendance, reviews, promotions and recruitment ------------------------------------

hrRouter.get("/hr/attendance/settings", canRead, route(async (req, res) => send(res, 200, { ...(await staffAttendanceService.settings(tenant(req))), yourAddress: (req.ip || "").replace(/^::ffff:/, "") })));
hrRouter.put("/hr/attendance/settings", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 200, await staffAttendanceService.saveSettings(actorOf(req), req.body))));
hrRouter.get("/hr/attendance/day", canRead, route(async (req, res) => send(res, 200, await staffAttendanceService.day(tenant(req), query(req, "day")))));
hrRouter.put("/hr/attendance/day", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await staffAttendanceService.saveDay(actorOf(req), req.body))));
hrRouter.get("/hr/attendance/month", canRead, route(async (req, res) => send(res, 200, await staffAttendanceService.month(tenant(req), query(req, "month"), query(req, "personId") ? { type: query(req, "personType"), id: query(req, "personId") } : undefined))));

hrRouter.get("/hr/career", canRead, route(async (req, res) => send(res, 200, await careerService.list(tenant(req), { status: query(req, "status"), personType: query(req, "personType"), personId: query(req, "personId") }))));
hrRouter.get("/hr/career/candidates", canRead, route(async (req, res) => send(res, 200, await careerService.candidates(tenant(req)))));
hrRouter.post("/hr/career", requirePermissionKey("hr.create"), route(async (req, res) => send(res, 201, await careerService.propose(actorOf(req), req.body))));
hrRouter.post("/hr/career/:id/decide", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 200, await careerService.decide(actorOf(req), req.params.id, req.body))));

hrRouter.get("/hr/review-cycles", canRead, route(async (req, res) => send(res, 200, { cycles: await reviewsService.cycles(tenant(req)), defaults: reviewsService.defaults() })));
hrRouter.get("/hr/review-cycles/reviewers", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await reviewsService.reviewers(tenant(req)))));
hrRouter.post("/hr/review-cycles", requirePermissionKey("hr.create"), route(async (req, res) => send(res, 201, await reviewsService.start(actorOf(req), req.body))));
hrRouter.get("/hr/review-cycles/:id", canRead, route(async (req, res) => send(res, 200, await reviewsService.cycle(tenant(req), req.params.id))));
hrRouter.post("/hr/review-cycles/:id/assign", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await reviewsService.assign(actorOf(req), req.params.id, req.body))));
hrRouter.post("/hr/review-cycles/:id/close", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 200, await reviewsService.close(actorOf(req), req.params.id, req.body))));

hrRouter.get("/hr/vacancies", canRead, route(async (req, res) => send(res, 200, { vacancies: await recruitService.list(tenant(req)), code: await recruitService.code(tenant(req)) })));
hrRouter.post("/hr/vacancies", requirePermissionKey("hr.create"), route(async (req, res) => send(res, 201, await recruitService.save(actorOf(req), null, req.body))));
hrRouter.get("/hr/vacancies/:id", canRead, route(async (req, res) => send(res, 200, await recruitService.vacancy(tenant(req), req.params.id))));
hrRouter.put("/hr/vacancies/:id", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await recruitService.save(actorOf(req), req.params.id, req.body))));
hrRouter.post("/hr/vacancies/:id/candidates", requirePermissionKey("hr.create"), route(async (req, res) => send(res, 201, await recruitService.addByOffice(actorOf(req), req.params.id, req.body))));
hrRouter.get("/hr/candidates/:id", canRead, route(async (req, res) => send(res, 200, await recruitService.candidate(tenant(req), req.params.id))));
hrRouter.get("/hr/candidates/:id/cv", canRead, route(async (req, res) => sendBinary(res, await recruitService.cv(tenant(req), req.params.id))));
hrRouter.post("/hr/candidates/:id/move", requirePermissionKey("hr.update"), route(async (req, res) => send(res, 200, await recruitService.move(actorOf(req), req.params.id, req.body))));
hrRouter.post("/hr/candidates/:id/hire", requirePermissionKey("hr.approve"), route(async (req, res) => send(res, 201, await recruitService.hire(actorOf(req), req.params.id, req.body))));
hrRouter.delete("/hr/candidates/:id", requirePermissionKey("hr.delete"), route(async (req, res) => send(res, 200, await recruitService.remove(actorOf(req), req.params.id))));
