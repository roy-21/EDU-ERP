import { Request, Router } from "express";
import { postgresService } from "../../database/postgres";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { SYSTEM_ROLES } from "../identity/identity.catalog";
import { fail } from "../academics/academics.common";
import { applicationsService, flowsService } from "./applications.service";
import { notifyHealth } from "./applications-notify.service";
import { workflowsService } from "../workflow/definitions.service";
import { studentRequestsService } from "../portal/student-requests.service";

// Application Management. Every signed-in person sees their own applications and the steps
// waiting for them; the service decides who may see or act on each application.

export const applicationsRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const signedIn = (req: Request) => {
  if (!req.user || req.user.role === "SERVICE_INTERNAL") fail(403, "Applications are for signed-in people.");
};

applicationsRouter.get("/applications/summary", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.counts(actorOf(req)));
}));
applicationsRouter.get("/applications", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.list(actorOf(req), query(req, "scope") || "mine",
    { status: query(req, "status") || undefined, type: query(req, "type") || undefined, search: query(req, "search") }));
}));

// The flow of an application type: who signs and approves, in order, before the decision.
applicationsRouter.get("/applications/flows/:type", route(async (req, res) => {
  signedIn(req);
  if (!flowsService.canManage(actorOf(req), req.params.type)) fail(403, "You cannot see this flow.");
  send(res, 200, await flowsService.get(req.institutionId as string, req.params.type));
}));
applicationsRouter.put("/applications/flows/:type", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await flowsService.save(actorOf(req), req.params.type, req.body));
}));

// People and roles to put in a flow or send an application to.
applicationsRouter.get("/applications/people", route(async (req, res) => {
  signedIn(req);
  const { rows } = await postgresService.query(
    `SELECT u.id, u.full_name, u.role, COALESCE(r.name, u.role) AS role_name FROM erp_users u
     LEFT JOIN erp_roles r ON r.id = u.role AND r.institution_id = u.institution_id
     WHERE u.institution_id = $1 AND u.status = 'ACTIVE' AND u.role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER', 'SUPER_ADMIN')
       AND ($2 = '' OR u.full_name ILIKE '%' || $2 || '%') ORDER BY u.full_name LIMIT 200`, [req.institutionId, query(req, "search")]);
  const roles = (await postgresService.query("SELECT id, name FROM erp_roles WHERE institution_id = $1 ORDER BY name", [req.institutionId])).rows;
  const hidden = new Set(["SUPER_ADMIN", "STUDENT", "GUARDIAN", "NOT_SYSTEM_USER"]);
  send(res, 200, {
    users: rows.map((row: any) => ({ id: row.id, name: row.full_name, role: row.role, roleName: SYSTEM_ROLES[row.role]?.name || row.role_name })),
    roles: [...Object.entries(SYSTEM_ROLES).filter(([id]) => !hidden.has(id)).map(([id, role]) => ({ id, name: role.name })), ...roles],
  });
}));

// Student requests (transcript, certificate, ID card, hostel seat, scholarship, grievance):
// the office's list of one kind, and marking an approved one done.
applicationsRouter.get("/applications/requests/:kind", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await studentRequestsService.list(actorOf(req), req.params.kind, { status: query(req, "status") || undefined, search: query(req, "search") }));
}));
applicationsRouter.post("/applications/requests/item/:id/complete", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await studentRequestsService.complete(actorOf(req), req.params.id, req.body));
}));
applicationsRouter.get("/applications/notifications/health", route(async (req, res) => {
  signedIn(req);
  send(res, 200, notifyHealth);
}));

// Requests of the institution's own design (Dynamic Workflow Engine) that this person may send.
applicationsRouter.get("/applications/startable", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await workflowsService.startable(req.institutionId as string, req.user!.role));
}));
applicationsRouter.post("/applications/startable/:id", route(async (req, res) => {
  signedIn(req);
  send(res, 201, await workflowsService.start(actorOf(req), req.params.id, req.body, null));
}));

applicationsRouter.get("/applications/:id", route(async (req, res) => {
  signedIn(req);
  const actor = actorOf(req);
  const detail = await applicationsService.get(actor, req.params.id);
  send(res, 200, { ...detail, request: await studentRequestsService.ofApplication(actor, req.params.id) });
}));
applicationsRouter.get("/applications/:id/attachment", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.attachment(actorOf(req), req.params.id));
}));
applicationsRouter.post("/applications/:id/sign", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.sign(actorOf(req), req.params.id, req.body));
}));
applicationsRouter.post("/applications/:id/decline", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.decline(actorOf(req), req.params.id, req.body));
}));
applicationsRouter.post("/applications/:id/request-signature", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.requestSignature(actorOf(req), req.params.id, req.body));
}));
applicationsRouter.post("/applications/:id/steps/:stepId/skip", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.skip(actorOf(req), req.params.id, req.params.stepId, req.body));
}));
applicationsRouter.post("/applications/:id/steps/:stepId/move", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.move(actorOf(req), req.params.id, req.params.stepId, req.body));
}));
applicationsRouter.post("/applications/:id/decide", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.decide(actorOf(req), req.params.id, req.body));
}));
applicationsRouter.post("/applications/:id/cancel", route(async (req, res) => {
  signedIn(req);
  send(res, 200, await applicationsService.cancel(actorOf(req), req.params.id));
}));
