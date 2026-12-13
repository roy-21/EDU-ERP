import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { perMinute } from "../../middleware/rate-limit";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { votingService } from "./voting.service";

// Module 14. Managing needs a permission; voting needs only a place on the voter list.
export const votingRouter = Router();
const read = requirePermissionKey("voting.read");
const create = requirePermissionKey("voting.create");
const update = requirePermissionKey("voting.update");
const approve = requirePermissionKey("voting.approve");
const inst = (req: Request) => req.institutionId as string;
const me = (req: Request) => req.user!.userId;
const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const enabled = (req: Request, res: Response, next: NextFunction) =>
  req.user?.modules.includes("voting") ? next() : void res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use the voting module." });

votingRouter.get("/voting/summary", read, route(async (req, res) => send(res, 200, await votingService.summary(inst(req)))));
votingRouter.get("/voting/ballots", read, route(async (req, res) => send(res, 200, await votingService.list(inst(req), { kind: word(req.query.kind), secret: req.query.secret === "1" }))));
votingRouter.post("/voting/ballots", create, route(async (req, res) => send(res, 201, await votingService.save(actorOf(req), null, req.body))));
votingRouter.get("/voting/ballots/:id", read, route(async (req, res) => send(res, 200, await votingService.get(inst(req), req.params.id))));
votingRouter.put("/voting/ballots/:id", update, route(async (req, res) => send(res, 200, await votingService.save(actorOf(req), req.params.id, req.body))));
votingRouter.delete("/voting/ballots/:id", requirePermissionKey("voting.delete"), route(async (req, res) => send(res, 200, await votingService.remove(actorOf(req), req.params.id))));
votingRouter.post("/voting/ballots/:id/publish", approve, route(async (req, res) => send(res, 200, await votingService.publish(actorOf(req), req.params.id))));
votingRouter.post("/voting/ballots/:id/change", approve, route(async (req, res) => send(res, 200, await votingService.change(actorOf(req), req.params.id, req.body))));
votingRouter.get("/voting/ballots/:id/roll", read, route(async (req, res) => send(res, 200, await votingService.roll(inst(req), req.params.id, word(req.query.search)))));
votingRouter.post("/voting/ballots/:id/roll", update, route(async (req, res) => send(res, 200, await votingService.updateRoll(actorOf(req), req.params.id))));
votingRouter.post("/voting/ballots/:id/remind", update, route(async (req, res) => send(res, 200, await votingService.remind(actorOf(req), req.params.id))));
votingRouter.get("/voting/ballots/:id/results", read, route(async (req, res) => send(res, 200, await votingService.results(inst(req), req.params.id))));
votingRouter.post("/voting/ballots/:id/results", approve, route(async (req, res) => send(res, 200, await votingService.publishResults(actorOf(req), req.params.id, req.body?.publish !== false))));

votingRouter.get("/my/votes", enabled, route(async (req, res) => send(res, 200, await votingService.mine(inst(req), me(req)))));
votingRouter.get("/my/votes/:id", enabled, route(async (req, res) => send(res, 200, await votingService.paper(inst(req), me(req), req.params.id))));
votingRouter.post("/my/votes/:id", enabled, route(async (req, res) => send(res, 201, await votingService.vote(inst(req), me(req), req.params.id, req.body))));
votingRouter.get("/my/votes/:id/receipt", enabled, perMinute(20), route(async (req, res) => send(res, 200, await votingService.checkReceipt(inst(req), me(req), req.params.id, word(req.query.code)))));
