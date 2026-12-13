import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { perMinute } from "../../middleware/rate-limit";
import { fail, has } from "../academics/academics.common";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { portalUser, subjectOf } from "../portal/portal.controller";
import { signatoriesService, templatesService } from "./certificate-setup.service";
import { certificatesService } from "./certificates.service";

// Anyone may check a certificate by the code printed on it, without signing in.
export const certificatePublicRouter = Router();
certificatePublicRouter.get("/public/certificates/:code", perMinute(30), route(async (req, res) =>
  send(res, 200, await certificatesService.check(req.params.code, req.query.q === "1" ? "QR" : "CODE"))));

export const certificateRouter = Router();
const read = requirePermissionKey("certificate.read");
const create = requirePermissionKey("certificate.create");
const manage = requirePermissionKey("certificate.approve");
const inst = (req: Request) => req.institutionId as string;
const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");
// Signatories need no permission of the module, but they are staff of the institution.
const staff = (req: Request, res: Response, next: NextFunction) =>
  ["STUDENT", "GUARDIAN"].includes(req.user?.role || "") || !req.user?.modules.includes("certificate")
    ? void res.status(403).json({ success: false, statusCode: 403, error: "This page is for staff." }) : next();

certificateRouter.get("/certificates/summary", read, route(async (req, res) => send(res, 200, await certificatesService.summary(inst(req)))));
certificateRouter.get("/certificates/templates", read, route(async (req, res) => send(res, 200, await templatesService.list(inst(req)))));
certificateRouter.post("/certificates/templates", manage, route(async (req, res) => send(res, 201, await templatesService.save(actorOf(req), null, req.body))));
certificateRouter.post("/certificates/templates/ready-made", manage, route(async (req, res) => send(res, 201, await templatesService.addReadyMade(actorOf(req)))));
certificateRouter.put("/certificates/templates/:id", manage, route(async (req, res) => send(res, 200, await templatesService.save(actorOf(req), req.params.id, req.body))));
certificateRouter.delete("/certificates/templates/:id", manage, route(async (req, res) => send(res, 200, await templatesService.remove(actorOf(req), req.params.id))));

certificateRouter.get("/certificates/signatories", read, route(async (req, res) => send(res, 200, await signatoriesService.list(inst(req)))));
certificateRouter.get("/certificates/signatories/accounts", manage, route(async (req, res) => send(res, 200, await signatoriesService.accounts(inst(req)))));
certificateRouter.post("/certificates/signatories", manage, route(async (req, res) => send(res, 201, await signatoriesService.save(actorOf(req), null, req.body))));
certificateRouter.put("/certificates/signatories/:id", manage, route(async (req, res) => send(res, 200, await signatoriesService.save(actorOf(req), req.params.id, req.body))));

certificateRouter.get("/certificates/people", create, route(async (req, res) => send(res, 200, await certificatesService.people(inst(req), { sectionId: word(req.query.sectionId), search: word(req.query.search) }))));
certificateRouter.get("/certificates/sections", create, route(async (req, res) => {
  const { rows } = await postgresService.query(
    `SELECT s.id, p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ') · ' || se.name AS label FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id
     WHERE s.institution_id = $1 ORDER BY se.is_current DESC, se.starts_on DESC, p.code, s.term_no, s.name`, [inst(req)]);
  send(res, 200, rows);
}));
certificateRouter.get("/certificates/to-sign", staff, route(async (req, res) => send(res, 200, await certificatesService.toSign(actorOf(req)))));
certificateRouter.post("/certificates/sign", staff, route(async (req, res) => send(res, 200, await certificatesService.sign(actorOf(req), req.body))));

certificateRouter.get("/certificates", read, route(async (req, res) => send(res, 200, await certificatesService.list(inst(req), { status: word(req.query.status), search: word(req.query.search) }))));
certificateRouter.post("/certificates", create, route(async (req, res) => send(res, req.body?.preview === true ? 200 : 201, await certificatesService.prepare(actorOf(req), req.body))));
certificateRouter.get("/certificates/:id", read, route(async (req, res) => send(res, 200, await certificatesService.view(inst(req), req.params.id))));
certificateRouter.post("/certificates/:id/cancel", staff, route(async (req, res) => send(res, 200, await certificatesService.cancel(actorOf(req), req.params.id, req.body, has(req, "certificate.create") || has(req, "certificate.approve")))));
certificateRouter.post("/certificates/:id/revoke", manage, route(async (req, res) => send(res, 200, await certificatesService.revoke(actorOf(req), req.params.id, req.body))));

const studentIdOf = async (req: Request): Promise<string> =>
  (await postgresService.query("SELECT id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [inst(req), await subjectOf(req)])).rows[0]?.id || "";
certificateRouter.get("/portal/certificates", portalUser, route(async (req, res) => send(res, 200, await certificatesService.ofStudent(await studentIdOf(req)))));
certificateRouter.get("/portal/certificates/:id", portalUser, route(async (req, res) => send(res, 200, await certificatesService.view(inst(req), req.params.id, (await studentIdOf(req)) || fail(404, "Certificate not found.")))));
