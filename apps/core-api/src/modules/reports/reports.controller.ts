import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { perMinute } from "../../middleware/rate-limit";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { sendBinary } from "../library/library.controller";
import { reportsService } from "./reports.service";

// Module 24. reports.read opens the module; each kind of data also needs the permission of the
// module it comes from (see the catalogue).
export const reportsPublicRouter = Router();
reportsPublicRouter.get("/public/reports/:key.:format(csv|json)", perMinute(20), route(async (req, res) => {
  const data = await reportsService.readFeed(req.params.key, req.params.format);
  res.setHeader("Cache-Control", "private, no-store");
  if (data.json) res.json(data.json);
  else res.type("text/csv; charset=utf-8").send(data.csv);
}));

export const reportsRouter = Router();
const read = requirePermissionKey("reports.read");
const create = requirePermissionKey("reports.create");
const inst = (req: Request) => req.institutionId as string;

reportsRouter.get("/reports/catalog", read, route(async (req, res) => send(res, 200, reportsService.catalog(actorOf(req).permissions))));
reportsRouter.post("/reports/run", read, route(async (req, res) => send(res, 200, await reportsService.run(inst(req), actorOf(req).permissions, req.body?.spec))));
reportsRouter.post("/reports/file", read, route(async (req, res) => sendBinary(res, await reportsService.file(actorOf(req), req.body))));
reportsRouter.get("/reports/values/:dataset/:column", read, route(async (req, res) => send(res, 200, await reportsService.values(inst(req), actorOf(req).permissions, req.params.dataset, req.params.column))));
reportsRouter.get("/reports/saved", read, route(async (req, res) => send(res, 200, await reportsService.saved(actorOf(req)))));
reportsRouter.post("/reports/saved", create, route(async (req, res) => send(res, 201, await reportsService.save(actorOf(req), null, req.body))));
reportsRouter.put("/reports/saved/:id", create, route(async (req, res) => send(res, 200, await reportsService.save(actorOf(req), req.params.id, req.body))));
reportsRouter.delete("/reports/saved/:id", create, route(async (req, res) => send(res, 200, await reportsService.remove(actorOf(req), req.params.id))));
reportsRouter.post("/reports/saved/:id/feed", create, route(async (req, res) => send(res, 200, await reportsService.feed(actorOf(req), req.params.id, req.body))));
