import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { backupService } from "../backup/backup.service";
import { actorOf } from "../identity/identity.controller";
import { INSTANCE } from "./monitoring.sampler";
import { monitoringService, Viewer } from "./monitoring.service";

// System monitoring. "monitoring.read" opens every page, "monitoring.update" marks an error as
// dealt with. Only a super admin sees the whole platform.
export const monitoringRouter = Router();

// The AI and voice services hold every permission; the state of the server is not their business.
const people = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.role !== "SERVICE_INTERNAL") return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Only a signed-in person can see the system's state." });
};
const read = [people, requirePermissionKey("monitoring.read")];
const change = [people, requirePermissionKey("monitoring.update")];

const viewerOf = (req: Request): Viewer => ({
  whole: req.user?.role === "SUPER_ADMIN",
  institutionId: req.institutionId as string,
  name: req.user?.fullName || req.user?.username || req.user?.email || "",
});
const given = (value: unknown) => (typeof value === "string" ? value : undefined);

const page = (path: string, load: (viewer: Viewer, req: Request) => Promise<unknown>) =>
  monitoringRouter.get(`/monitoring/${path}`, read, route(async (req, res) => send(res, 200, await load(viewerOf(req), req))));

page("overview", (viewer) => monitoringService.overview(viewer));
page("server", (viewer, req) => monitoringService.server(viewer, given(req.query.hours)));
page("database", (viewer) => monitoringService.database(viewer));
page("backups", (viewer) => backupService.state(viewer.whole));
page("cache", (viewer) => monitoringService.cache(viewer));
page("queues", (viewer) => monitoringService.queues(viewer));
page("jobs", (viewer) => monitoringService.jobs(viewer));
page("storage", (viewer) => monitoringService.storage(viewer));
page("requests", (viewer, req) => monitoringService.requests(viewer, given(req.query.hours)));
page("errors", (viewer, req) => monitoringService.errors(viewer, {
  status: given(req.query.status), source: given(req.query.source), search: given(req.query.search), page: given(req.query.page),
}));

// Answers at once: a large database takes minutes, and the page asks how it went.
monitoringRouter.post("/monitoring/backups", change,
  route(async (req, res) => send(res, 202, await backupService.makeNow(actorOf(req), viewerOf(req).whole, INSTANCE))));
monitoringRouter.put("/monitoring/errors/:id/status", change,
  route(async (req, res) => send(res, 200, await monitoringService.setErrorStatus(viewerOf(req), req.params.id, req.body))));
