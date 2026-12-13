import { Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { integrationsService } from "./integrations.service";

export const integrationsRouter = Router();
const read = requirePermissionKey("api.read");

integrationsRouter.get("/integrations/overview", read, route(async (req, res) => send(res, 200, await integrationsService.overview(req.institutionId as string))));
integrationsRouter.get("/integrations/rest", read, route(async (req, res) => send(res, 200, await integrationsService.rest(req.institutionId as string))));
