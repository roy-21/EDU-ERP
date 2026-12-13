import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { perMinute } from "../../middleware/rate-limit";
import { has } from "../academics/academics.common";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { portalUser, subjectOf } from "../portal/portal.controller";
import { busesService, driversService, routesService } from "./fleet.service";
import { passesService } from "./passes.service";
import { tripsService } from "./trips.service";

// Module 18. A driver needs no permission of the module: the account is named on the driver's record.
export const transportPublicRouter = Router();
transportPublicRouter.post("/public/transport/position", perMinute(120), route(async (req, res) => send(res, 200, await tripsService.device(String(req.headers["x-device-key"] || req.body?.key || ""), req.body))));

export const transportRouter = Router();
const read = requirePermissionKey("transport.read");
const create = requirePermissionKey("transport.create");
const update = requirePermissionKey("transport.update");
const approve = requirePermissionKey("transport.approve");
const inst = (req: Request) => req.institutionId as string;
const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const office = (req: Request) => has(req, "transport.update");
const enabled = (req: Request, res: Response, next: NextFunction) =>
  req.user?.modules.includes("transport") ? next() : void res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use the transport module." });

transportRouter.get("/transport/summary", read, route(async (req, res) => send(res, 200, await tripsService.summary(inst(req)))));
transportRouter.get("/transport/buses", read, route(async (req, res) => send(res, 200, await busesService.list(inst(req)))));
transportRouter.post("/transport/buses", create, route(async (req, res) => send(res, 201, await busesService.save(actorOf(req), null, req.body))));
transportRouter.put("/transport/buses/:id", update, route(async (req, res) => send(res, 200, await busesService.save(actorOf(req), req.params.id, req.body))));
transportRouter.post("/transport/buses/:id/device", approve, route(async (req, res) => send(res, 200, await busesService.setDevice(actorOf(req), req.params.id, req.body))));
transportRouter.get("/transport/drivers", read, route(async (req, res) => send(res, 200, await driversService.list(inst(req)))));
transportRouter.get("/transport/drivers/accounts", update, route(async (req, res) => send(res, 200, await driversService.accounts(inst(req)))));
transportRouter.post("/transport/drivers", create, route(async (req, res) => send(res, 201, await driversService.save(actorOf(req), null, req.body))));
transportRouter.put("/transport/drivers/:id", update, route(async (req, res) => send(res, 200, await driversService.save(actorOf(req), req.params.id, req.body))));
transportRouter.get("/transport/routes", read, route(async (req, res) => send(res, 200, await routesService.list(inst(req)))));
transportRouter.post("/transport/routes", create, route(async (req, res) => send(res, 201, await routesService.save(actorOf(req), null, req.body))));
transportRouter.put("/transport/routes/:id", update, route(async (req, res) => send(res, 200, await routesService.save(actorOf(req), req.params.id, req.body))));

transportRouter.get("/transport/passes", read, route(async (req, res) => send(res, 200, await passesService.list(inst(req), { routeId: word(req.query.routeId), status: word(req.query.status), search: word(req.query.search) }))));
transportRouter.get("/transport/people", create, route(async (req, res) => send(res, 200, await passesService.people(inst(req), word(req.query.search)))));
transportRouter.post("/transport/passes", create, route(async (req, res) => send(res, 201, await passesService.create(actorOf(req), req.body))));
transportRouter.get("/transport/passes/:id", read, route(async (req, res) => send(res, 200, await passesService.get(inst(req), req.params.id))));
transportRouter.post("/transport/passes/:id/decide", approve, route(async (req, res) => send(res, 200, await passesService.decide(actorOf(req), req.params.id, req.body))));
transportRouter.post("/transport/passes/:id/cancel", update, route(async (req, res) => send(res, 200, await passesService.cancel(actorOf(req), req.params.id, req.body))));

transportRouter.get("/transport/live", read, route(async (req, res) => send(res, 200, await tripsService.live(inst(req)))));
transportRouter.get("/transport/trips", read, route(async (req, res) => send(res, 200, await tripsService.history(inst(req), { from: word(req.query.from), to: word(req.query.to), routeId: word(req.query.routeId) }))));
transportRouter.get("/transport/trips/:id", read, route(async (req, res) => send(res, 200, await tripsService.get(inst(req), req.params.id))));

// The driver's page. Every call checks that the trip is the driver's own, or that the office is calling.
transportRouter.get("/my/driving", enabled, route(async (req, res) => send(res, 200, await tripsService.me(actorOf(req)))));
transportRouter.post("/my/trips", enabled, route(async (req, res) => send(res, 201, await tripsService.start(actorOf(req), req.body, office(req)))));
transportRouter.post("/my/trips/:id/position", enabled, route(async (req, res) => send(res, 200, await tripsService.position(actorOf(req), req.params.id, req.body, office(req)))));
transportRouter.post("/my/trips/:id/board", enabled, route(async (req, res) => send(res, 200, await tripsService.board(actorOf(req), req.params.id, req.body, office(req)))));
transportRouter.post("/my/trips/:id/end", enabled, route(async (req, res) => send(res, 200, await tripsService.end(actorOf(req), req.params.id, req.body, office(req)))));

const studentIdOf = async (req: Request): Promise<string> =>
  (await postgresService.query("SELECT id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [inst(req), await subjectOf(req)])).rows[0]?.id || "";
transportRouter.get("/portal/transport", portalUser, enabled, route(async (req, res) => {
  const studentId = await studentIdOf(req);
  const passes = studentId ? await passesService.ofStudent(inst(req), studentId) : [];
  const running = passes.find((pass: any) => pass.status === "ACTIVE");
  // Where the bus is, only for those who have a pass on it. The driver's number comes with it.
  const trips = running ? (await tripsService.live(inst(req), running.routeId)).map(({ capacity, busId, ...trip }: any) => trip) : [];
  const routes = studentId ? (await routesService.list(inst(req), true)).map((item: any) => ({ id: item.id, name: item.name, note: item.note, fare: item.fare, days: item.days, isFull: item.capacity > 0 && item.passes >= item.capacity, stops: item.stops.map(({ lat, lng, routeId, ...stop }: any) => stop) })) : [];
  send(res, 200, { passes, trips, routes });
}));
transportRouter.post("/portal/transport/passes", portalUser, enabled, route(async (req, res) => send(res, 201, await passesService.ask(actorOf(req), await subjectOf(req), req.body))));
transportRouter.post("/portal/transport/passes/:id/cancel", portalUser, enabled, route(async (req, res) => send(res, 200, await passesService.cancel(actorOf(req), req.params.id, req.body, (await studentIdOf(req)) || "none"))));
