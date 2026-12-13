import { Request, Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { actorOf } from "../identity/identity.controller";
import { guardiansService } from "./guardians.service";

// The office's guardian management (module "guardian"). Guardians use /portal/school.
export const guardiansRouter = Router();

const canRead = requirePermissionKey("guardian.read");
const canUpdate = requirePermissionKey("guardian.update");
const canCreate = requirePermissionKey("guardian.create");
const sender = (req: Request) => ({ ...actorOf(req), name: req.user!.fullName || req.user!.username || "School office" });
const inst = (req: Request) => req.institutionId as string;

guardiansRouter.get("/guardians", canRead, route(async (req, res) => send(res, 200, await guardiansService.directory(inst(req), req.query))));
guardiansRouter.post("/guardians/accounts", canCreate, route(async (req, res) => send(res, 201, await guardiansService.createAccount(actorOf(req), req.body?.studentId))));
guardiansRouter.get("/guardians/students", canRead, route(async (req, res) => send(res, 200, await guardiansService.studentSearch(inst(req), req.query.search))));
guardiansRouter.get("/guardians/of-student/:studentNo", canRead, route(async (req, res) => send(res, 200, await guardiansService.ofStudent(inst(req), String(req.params.studentNo)))));

guardiansRouter.get("/guardians/audience", canRead, route(async (req, res) => send(res, 200, await guardiansService.audienceOptions(inst(req)))));
guardiansRouter.post("/guardians/audience/preview", canRead, route(async (req, res) => send(res, 200, await guardiansService.preview(inst(req), req.body?.audience))));
guardiansRouter.get("/guardians/messages", canRead, route(async (req, res) => send(res, 200, await guardiansService.messages(inst(req)))));
guardiansRouter.post("/guardians/messages", canUpdate, route(async (req, res) => send(res, 201, await guardiansService.sendMessage(sender(req), req.body))));
guardiansRouter.get("/guardians/meetings", canRead, route(async (req, res) => send(res, 200, await guardiansService.meetings(inst(req)))));
guardiansRouter.post("/guardians/meetings", canUpdate, route(async (req, res) => send(res, 201, await guardiansService.createMeeting(sender(req), req.body))));
guardiansRouter.get("/guardians/meetings/:id", canRead, route(async (req, res) => send(res, 200, await guardiansService.meeting(inst(req), String(req.params.id)))));
guardiansRouter.post("/guardians/meetings/:id/cancel", canUpdate, route(async (req, res) => send(res, 200, await guardiansService.cancelMeeting(actorOf(req), String(req.params.id), req.body?.reason))));

guardiansRouter.get("/guardians/:id", canRead, route(async (req, res) => send(res, 200, await guardiansService.profile(inst(req), String(req.params.id)))));
guardiansRouter.put("/guardians/:id", canUpdate, route(async (req, res) => send(res, 200, await guardiansService.update(actorOf(req), String(req.params.id), req.body))));
guardiansRouter.post("/guardians/:id/send-sign-in", canUpdate, route(async (req, res) => send(res, 200, await guardiansService.sendSignIn(actorOf(req), String(req.params.id)))));
guardiansRouter.post("/guardians/:id/links", canUpdate, route(async (req, res) => send(res, 201, await guardiansService.addLink(actorOf(req), String(req.params.id), req.body))));
guardiansRouter.put("/guardians/:id/links/:studentNo", canUpdate, route(async (req, res) => send(res, 200, await guardiansService.updateLink(actorOf(req), String(req.params.id), String(req.params.studentNo), req.body))));
guardiansRouter.delete("/guardians/:id/links/:studentNo", canUpdate, route(async (req, res) => send(res, 200, await guardiansService.removeLink(actorOf(req), String(req.params.id), String(req.params.studentNo)))));
