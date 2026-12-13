import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { perMinute } from "../../middleware/rate-limit";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { alertsService } from "./alerts.service";
import { channelsService } from "./channels.service";
import { messagesService } from "./messages.service";

// Module 25. "/notify/me" is every signed-in person's own choice of channels.
export const notifyRouter = Router();
const read = requirePermissionKey("notification.read");
const create = requirePermissionKey("notification.create");
const update = requirePermissionKey("notification.update");
const inst = (req: Request) => req.institutionId as string;
const word = (value: unknown) => (typeof value === "string" ? value : "");

notifyRouter.get("/notify/me", route(async (req, res) => send(res, 200, await channelsService.mine(inst(req), req.user!.userId))));
notifyRouter.post("/notify/me/browser", perMinute(20), route(async (req, res) => send(res, 200, await channelsService.addBrowser(inst(req), req.user!.userId, req.body))));
notifyRouter.post("/notify/me/telegram", perMinute(20), route(async (req, res) => send(res, 200, await channelsService.telegramCode(inst(req), req.user!.userId))));
notifyRouter.post("/notify/me/telegram/check", perMinute(20), route(async (req, res) => send(res, 200, await channelsService.telegramCheck(inst(req), req.user!.userId))));
notifyRouter.delete("/notify/me/links/:id", route(async (req, res) => send(res, 200, await channelsService.removeLink(inst(req), req.user!.userId, req.params.id))));

notifyRouter.get("/notify/channels", read, route(async (req, res) => send(res, 200, await channelsService.list(inst(req)))));
notifyRouter.put("/notify/channels/:channel", update, route(async (req, res) => send(res, 200, await channelsService.save(actorOf(req), req.params.channel, req.body))));
notifyRouter.delete("/notify/channels/:channel", update, route(async (req, res) => send(res, 200, await channelsService.remove(actorOf(req), req.params.channel))));
notifyRouter.post("/notify/channels/:channel/test", create, perMinute(10), route(async (req, res) => send(res, 200, await messagesService.test(actorOf(req), req.params.channel))));

notifyRouter.post("/notify/preview", create, route(async (req, res) => send(res, 200, await messagesService.preview(inst(req), req.body))));
notifyRouter.get("/notify/messages", read, route(async (req, res) => send(res, 200, await messagesService.list(inst(req), { state: word(req.query.state), channel: word(req.query.channel), source: word(req.query.source) }))));
notifyRouter.post("/notify/messages", create, perMinute(20), route(async (req, res) => send(res, 201, await messagesService.create(actorOf(req), req.body))));
notifyRouter.get("/notify/messages/:id", read, route(async (req, res) => send(res, 200, await messagesService.get(inst(req), req.params.id))));
notifyRouter.post("/notify/messages/:id/cancel", create, route(async (req, res) => send(res, 200, await messagesService.cancel(actorOf(req), req.params.id))));
notifyRouter.post("/notify/messages/:id/retry", create, route(async (req, res) => send(res, 200, await messagesService.retry(actorOf(req), req.params.id))));

notifyRouter.get("/notify/alerts", read, route(async (req, res) => send(res, 200, await alertsService.list(inst(req)))));
notifyRouter.put("/notify/alerts/:kind", update, route(async (req, res) => send(res, 200, await alertsService.save(actorOf(req), req.params.kind, req.body))));
notifyRouter.post("/notify/alerts/run", update, perMinute(5), route(async (req, res) => send(res, 200, await alertsService.runNow(actorOf(req)))));
