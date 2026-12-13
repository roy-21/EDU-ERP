import { Router, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../../config/environment";
import { authMiddleware, requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { SYSTEM_ROLES, isSystemRole } from "../identity/identity.catalog";
import { Principal, changePassword, loadPrincipal, signIn, signInWithCode, usersService } from "../identity/identity.service";
import { actorOf } from "../identity/identity.controller";
import { passwordResetService } from "./password-reset.service";

export const authRouter = Router();

const PORTAL_HOME: Record<string, string> = { STUDENT: "/portal", GUARDIAN: "/portal" };

// Ticked "Keep me signed in": a month on the person's own device. Otherwise a working day.
const LONG = "30d";
const SHORT = "8h";

// Whether the session that came with this request is a long one, so the one that replaces it is too.
export const isLongSession = (req: Request): boolean =>
  (jwt.decode(String(req.headers.authorization || "").replace(/^Bearer /, "")) as any)?.remember === true;

export const session = (principal: Principal, remember = false) => {
  const token = jwt.sign(
    { userId: principal.userId, institutionId: principal.institutionId, role: principal.role, email: principal.email, username: principal.username, ...(remember ? { remember } : {}) },
    config.jwtSecret,
    // A temporary password only buys enough time to choose a new one.
    { expiresIn: principal.mustChangePassword ? "15m" : remember ? LONG : SHORT }
  );
  return {
    token,
    remember,
    mustChangePassword: principal.mustChangePassword,
    home: PORTAL_HOME[principal.role] || "/admin",
    user: {
      id: principal.userId,
      email: principal.email,
      username: principal.username,
      fullName: principal.fullName,
      role: principal.role,
      roleName: principal.roleName,
      institutionId: principal.institutionId,
      institutionName: principal.tenantName,
      permissions: principal.permissions,
      modules: principal.modules,
    },
  };
};

// Between the password and the code the browser holds a ticket. It is signed with another key, so it opens nothing else.
const TICKET_KEY = `${config.jwtSecret}:two-step`;

// The person whose session came with a request that does not need one.
const signedInAs = async (req: Request): Promise<string | null> => {
  try {
    const decoded: any = jwt.verify(String(req.headers.authorization || "").replace(/^Bearer /, ""), config.jwtSecret);
    return (await loadPrincipal(String(decoded.userId || ""), Number(decoded.iat || 0))).principal?.userId || null;
  } catch {
    return null;
  }
};

authRouter.post("/auth/login", route(async (req: Request, res: Response) => {
  const { username, email, password } = req.body || {};
  const identifier = typeof username === "string" && username ? username : email;
  if (typeof identifier !== "string" || !identifier || typeof password !== "string" || !password) {
    res.status(400).json({ success: false, statusCode: 400, error: "Username/email and password are required." });
    return;
  }
  const remember = req.body.remember === true;
  const { principal, waitingFor } = await signIn(identifier, password);
  send(res, 200, principal ? session(principal, remember) : { twoStepRequired: true, ticket: jwt.sign({ ticketFor: waitingFor, remember }, TICKET_KEY, { expiresIn: "5m" }) });
}));

authRouter.post("/auth/two-step", route(async (req: Request, res: Response) => {
  let userId = "";
  let remember = false;
  try {
    const ticket: any = jwt.verify(String(req.body?.ticket || ""), TICKET_KEY);
    userId = String(ticket.ticketFor || "");
    remember = ticket.remember === true;
  } catch {
    res.status(401).json({ success: false, statusCode: 401, error: "This took too long. Type your password again.", code: "TICKET_EXPIRED" });
    return;
  }
  send(res, 200, session(await signInWithCode(userId, req.body?.code), remember));
}));

// Needs the current password. Every older session ends, so a fresh token is returned.
authRouter.post("/auth/change-password", route(async (req: Request, res: Response) => {
  const { username, email, currentPassword, newPassword } = req.body || {};
  const identifier = typeof username === "string" && username ? username : email;
  if (typeof identifier !== "string" || !identifier || typeof currentPassword !== "string" || !currentPassword) {
    res.status(400).json({ success: false, statusCode: 400, error: "username, currentPassword, and newPassword are required." });
    return;
  }
  const principal = await changePassword(identifier, currentPassword, newPassword, await signedInAs(req));
  send(res, 200, { ...session(principal, isLongSession(req)), message: "Password changed successfully." });
}));

// A forgotten password. Nobody is signed in by these.
authRouter.post("/auth/forgot-password", route(async (req: Request, res: Response) => send(res, 200, passwordResetService.ask(req.body?.identifier, req.ip || ""))));
authRouter.post("/auth/reset-password/look", route(async (req: Request, res: Response) => send(res, 200, await passwordResetService.look(req.body?.token))));
authRouter.post("/auth/reset-password", route(async (req: Request, res: Response) => send(res, 200, await passwordResetService.choose(req.body?.token, req.body?.newPassword, req.ip || ""))));

authRouter.get("/auth/me", authMiddleware, (req: Request, res: Response): void => {
  const user = req.user!;
  send(res, 200, { ...user, roleName: SYSTEM_ROLES[user.role]?.name || user.role, home: PORTAL_HOME[user.role] || "/admin" });
});

// Kept for older screens. Same rules as creating a user from the Users page.
authRouter.post("/auth/provision-user", authMiddleware, requirePermissionKey("system.manage_users"), route(async (req: Request, res: Response) => {
  const role = String(req.body?.role || "");
  const result = await usersService.create(actorOf(req), { ...req.body, role: isSystemRole(role.toUpperCase()) ? role.toUpperCase() : role });
  send(res, 201, { user: { ...result.user, institutionId: req.institutionId }, credentials: result.credentials });
}));
