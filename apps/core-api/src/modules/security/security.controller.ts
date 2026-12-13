import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { isLongSession, session } from "../auth/auth.controller";
import { HostelError, route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { loadPrincipal, usersService } from "../identity/identity.service";
import { mySecurityService } from "./my-security.service";
import { securityService } from "./security.service";

export const securityRouter = Router();

// The AI and voice services hold every permission; people's sign-ins are not their business.
const person = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.role !== "SERVICE_INTERNAL") return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Only a signed-in person can open this." });
};
const manage = [person, requirePermissionKey("system.manage_users")];
const given = (value: unknown) => (typeof value === "string" ? value : undefined);

securityRouter.get("/security/overview", manage, route(async (req, res) =>
  send(res, 200, await securityService.overview(req.institutionId as string, req.user?.role === "SUPER_ADMIN"))));
securityRouter.get("/security/people", manage, route(async (req, res) => send(res, 200, await securityService.people(req.institutionId as string, given(req.query.filter)))));
securityRouter.get("/security/sign-ins", manage, route(async (req, res) => send(res, 200, await securityService.signIns(req.institutionId as string, {
  failed: req.query.failed === "1", search: given(req.query.search), before: given(req.query.before), limit: Number(req.query.limit) || undefined,
}))));
securityRouter.post("/security/people/:id/sign-out", manage, route(async (req, res) => send(res, 200, await usersService.signOut(actorOf(req), req.params.id))));
securityRouter.delete("/security/people/:id/two-step", manage, route(async (req, res) => send(res, 200, await usersService.removeTwoStep(actorOf(req), req.params.id))));

// ---- One's own account: no permission needed --------------------------------

// The earlier sessions are over, this one included, so the page gets a new one at once.
const freshSession = async (req: Request) => {
  const { principal } = await loadPrincipal(req.user!.userId, Math.floor(Date.now() / 1000) + 1);
  if (!principal) throw new HostelError(401, "Sign in again.");
  return session(principal, isLongSession(req));
};

securityRouter.get("/account/security", person, route(async (req, res) => send(res, 200, await mySecurityService.view(actorOf(req)))));
securityRouter.post("/account/security/two-step", person, route(async (req, res) => send(res, 200, await mySecurityService.start(actorOf(req), req.body))));
securityRouter.post("/account/security/two-step/confirm", person, route(async (req, res) => {
  const { codes } = await mySecurityService.confirm(actorOf(req), req.body);
  send(res, 200, { codes, session: await freshSession(req) });
}));
securityRouter.post("/account/security/two-step/off", person, route(async (req, res) => send(res, 200, await mySecurityService.turnOff(actorOf(req), req.body))));
securityRouter.post("/account/security/two-step/codes", person, route(async (req, res) => send(res, 200, await mySecurityService.newCodes(actorOf(req), req.body))));
securityRouter.post("/account/security/sign-out-others", person, route(async (req, res) => {
  await mySecurityService.signOutOthers(actorOf(req));
  send(res, 200, { session: await freshSession(req) });
}));
