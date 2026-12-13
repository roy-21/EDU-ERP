import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { authorityLinksService, oversightService } from "./oversight.service";
import { oversightDashboardService } from "./oversight-dashboard.service";
import { allocatorService } from "./allocator.service";
import { teacherForecastService } from "./oversight-forecast.service";

// An authority's side under /oversight (it needs the oversight module); an institution's side under
// /institution/authorities (its admin answers requests and decides what is shared).
export const oversightRouter = Router();

const inst = (req: Request) => req.institutionId as string;
const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const sees = requirePermissionKey("oversight.read", "oversight.manage_links");
const asks = requirePermissionKey("oversight.manage_links");

oversightRouter.get("/oversight/summary", sees, route(async (req, res) => send(res, 200, await oversightService.summary(inst(req)))));
// Totals across linked institutions, only from what each shares.
oversightRouter.get("/oversight/dashboard", sees, route(async (req, res) =>
  send(res, 200, await oversightDashboardService.get(inst(req), { district: query(req, "district"), area: query(req, "area"), type: query(req, "type") },
    { fresh: query(req, "fresh") === "1" }))));
// The Smart Resource Allocator: the authority works out a split (ai-api scores it), saves and approves it.
const allocates = requirePermissionKey("oversight.allocate");
oversightRouter.get("/oversight/allocator/setup", sees, route(async (_req, res) => send(res, 200, allocatorService.setup())));
oversightRouter.post("/oversight/allocator/preview", allocates, route(async (req, res) => send(res, 200, await allocatorService.compute(inst(req), req.body))));
oversightRouter.get("/oversight/allocator/runs", sees, route(async (req, res) => send(res, 200, await allocatorService.list(inst(req)))));
oversightRouter.post("/oversight/allocator/runs", allocates, route(async (req, res) => send(res, 201, await allocatorService.save(actorOf(req), req.body))));
oversightRouter.get("/oversight/allocator/runs/:id", sees, route(async (req, res) => send(res, 200, await allocatorService.get(inst(req), req.params.id))));
oversightRouter.post("/oversight/allocator/runs/:id/approve", allocates, route(async (req, res) => send(res, 200, await allocatorService.approve(actorOf(req), req.params.id))));
oversightRouter.delete("/oversight/allocator/runs/:id", allocates, route(async (req, res) => send(res, 200, await allocatorService.remove(actorOf(req), req.params.id))));

// Teacher need, projected from linked institutions that share enrolment and staff.
oversightRouter.get("/oversight/forecast/teachers", sees, route(async (req, res) =>
  send(res, 200, await teacherForecastService.get(inst(req), { ratio: Number(query(req, "ratio")), years: Number(query(req, "years")), fresh: query(req, "fresh") === "1" }))));
oversightRouter.get("/oversight/links", sees, route(async (req, res) => send(res, 200, await oversightService.links(inst(req), query(req, "status")))));
oversightRouter.get("/oversight/directory", sees, route(async (req, res) =>
  send(res, 200, await oversightService.directory(inst(req), { q: query(req, "q"), district: query(req, "district") }))));
oversightRouter.post("/oversight/requests", asks, route(async (req, res) => send(res, 201, await oversightService.request(actorOf(req), req.body))));
oversightRouter.post("/oversight/links/:id/close", asks, route(async (req, res) => send(res, 200, await oversightService.close(actorOf(req), req.params.id, req.body))));

const reads = requirePermissionKey("institution.read");
const decides = requirePermissionKey("institution.update");

oversightRouter.get("/institution/authorities", reads, route(async (req, res) => send(res, 200, await authorityLinksService.list(inst(req)))));
oversightRouter.post("/institution/authorities/:id/accept", decides, route(async (req, res) => send(res, 200, await authorityLinksService.accept(actorOf(req), req.params.id, req.body))));
oversightRouter.post("/institution/authorities/:id/decline", decides, route(async (req, res) => send(res, 200, await authorityLinksService.decline(actorOf(req), req.params.id, req.body))));
oversightRouter.put("/institution/authorities/:id/shares", decides, route(async (req, res) => send(res, 200, await authorityLinksService.setShares(actorOf(req), req.params.id, req.body))));
oversightRouter.post("/institution/authorities/:id/end", decides, route(async (req, res) => send(res, 200, await authorityLinksService.end(actorOf(req), req.params.id, req.body))));
