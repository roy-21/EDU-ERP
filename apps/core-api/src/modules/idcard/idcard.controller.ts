import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { perMinute } from "../../middleware/rate-limit";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { portalUser, subjectOf } from "../portal/portal.controller";
import { idCardsService } from "./idcard.service";

// The QR code on a card opens this, without signing in.
export const idCardPublicRouter = Router();
idCardPublicRouter.get("/public/id-cards/:token", perMinute(30), route(async (req, res) => send(res, 200, await idCardsService.check(req.params.token))));

export const idCardRouter = Router();
const read = requirePermissionKey("student.manage_cards");
const inst = (req: Request) => req.institutionId as string;
const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string).trim() : "");

idCardRouter.get("/id-cards/design", read, route(async (req, res) => send(res, 200, await idCardsService.design(inst(req)))));
idCardRouter.put("/id-cards/design", read, route(async (req, res) => send(res, 200, await idCardsService.saveDesign(actorOf(req), req.body))));
idCardRouter.get("/id-cards", read, route(async (req, res) => send(res, 200, await idCardsService.list(inst(req), { state: query(req, "state"), sectionId: query(req, "sectionId"), search: query(req, "search") }))));
idCardRouter.post("/id-cards/issue", read, route(async (req, res) => send(res, 201, await idCardsService.issue(actorOf(req), req.body))));
idCardRouter.post("/id-cards/print", read, route(async (req, res) => send(res, 200, await idCardsService.print(actorOf(req), req.body))));
idCardRouter.get("/id-cards/students/:id", read, route(async (req, res) => send(res, 200, await idCardsService.history(inst(req), req.params.id))));
idCardRouter.post("/id-cards/:id/hand-over", read, route(async (req, res) => send(res, 200, await idCardsService.handOver(actorOf(req), req.params.id))));
idCardRouter.post("/id-cards/:id/lost", read, route(async (req, res) => send(res, 200, await idCardsService.close(actorOf(req), req.params.id, "LOST", req.body))));
idCardRouter.post("/id-cards/:id/cancel", read, route(async (req, res) => send(res, 200, await idCardsService.close(actorOf(req), req.params.id, "CANCELLED", req.body))));
idCardRouter.put("/id-cards/:id/chip", read, route(async (req, res) => send(res, 200, await idCardsService.setChip(actorOf(req), req.params.id, req.body))));

idCardRouter.get("/portal/id-card", portalUser, route(async (req, res) => send(res, 200, await idCardsService.ofStudent(inst(req), await subjectOf(req)))));
idCardRouter.post("/portal/id-card/lost", portalUser, route(async (req, res) => send(res, 200, await idCardsService.reportLost(actorOf(req), await subjectOf(req)))));
