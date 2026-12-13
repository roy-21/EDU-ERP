import express, { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { sendBinary } from "../library/library.controller";
import { importsService } from "./imports.service";

// Module 30. Besides import-export, a person needs the right to add or change that kind of record.
export const importsRouter = Router();
const MAX_FILE = 10 * 1024 * 1024;
const read = requirePermissionKey("import-export.read");
const create = requirePermissionKey("import-export.create");
const word = (value: unknown) => (typeof value === "string" ? value : "");
const parse = express.raw({ type: () => true, limit: MAX_FILE });
const rawFile = (req: Request, res: Response, next: NextFunction) =>
  parse(req, res, (err?: any) => (err ? void res.status(413).json({ success: false, statusCode: 413, error: err.type === "entity.too.large" ? "The file must be 10 MB or smaller." : "The upload could not be read." }) : next()));

importsRouter.get("/imports/kinds", read, route(async (req, res) => send(res, 200, importsService.kinds(actorOf(req)))));
importsRouter.get("/imports/template/:kind", create, route(async (req, res) => sendBinary(res, await importsService.template(actorOf(req), req.params.kind, word(req.query.mode), word(req.query.format)))));
importsRouter.get("/imports", read, route(async (req, res) => send(res, 200, await importsService.list(actorOf(req)))));
importsRouter.post("/imports", create, rawFile, route(async (req, res) => send(res, 201, await importsService.check(actorOf(req), { kind: word(req.query.kind), mode: word(req.query.mode) }, req.body, req.headers["x-file-name"]))));
importsRouter.get("/imports/:id", read, route(async (req, res) => send(res, 200, await importsService.get(actorOf(req), req.params.id))));
importsRouter.post("/imports/:id/start", create, route(async (req, res) => send(res, 200, await importsService.start(actorOf(req), req.params.id))));
importsRouter.get("/imports/:id/leftovers", read, route(async (req, res) => sendBinary(res, await importsService.leftovers(actorOf(req), req.params.id))));
