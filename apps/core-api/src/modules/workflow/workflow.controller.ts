import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { oneOf } from "../academics/academics.common";
import { CATEGORIES, workflowsService } from "./definitions.service";
import { workflowOverview } from "./overview.service";
import { rulesService } from "./rules.service";

// Dynamic Workflow Engine. Designing and watching workflows is here; sending a request, signing
// and deciding are in Application Management, which every signed-in person has.

export const workflowRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const canRead = requirePermissionKey("workflow.read");
const canCreate = requirePermissionKey("workflow.create");
const canUpdate = requirePermissionKey("workflow.update");
const canDelete = requirePermissionKey("workflow.delete");

workflowRouter.get("/workflow/overview", canRead, route(async (req, res) => send(res, 200, await workflowOverview.get(req.institutionId as string))));
workflowRouter.get("/workflow/groups/:group", canRead, route(async (req, res) => {
  send(res, 200, await workflowOverview.group(actorOf(req), oneOf(req.params.group, "Kind of workflow", CATEGORIES)));
}));

workflowRouter.get("/workflow/definitions", canRead, route(async (req, res) => send(res, 200, await workflowsService.list(req.institutionId as string, query(req, "category")))));
workflowRouter.get("/workflow/definitions/:id", canRead, route(async (req, res) => send(res, 200, await workflowsService.get(req.institutionId as string, req.params.id))));
workflowRouter.post("/workflow/definitions", canCreate, route(async (req, res) => send(res, 201, await workflowsService.save(actorOf(req), null, req.body))));
workflowRouter.put("/workflow/definitions/:id", canUpdate, route(async (req, res) => send(res, 200, await workflowsService.save(actorOf(req), req.params.id, req.body))));
workflowRouter.put("/workflow/definitions/:id/status", canUpdate, route(async (req, res) => send(res, 200, await workflowsService.setStatus(actorOf(req), req.params.id, req.body))));
workflowRouter.delete("/workflow/definitions/:id", canDelete, route(async (req, res) => send(res, 200, await workflowsService.remove(actorOf(req), req.params.id))));

workflowRouter.get("/workflow/rules", canRead, route(async (req, res) => send(res, 200, await rulesService.list(req.institutionId as string))));
workflowRouter.get("/workflow/rules/options", canRead, route(async (req, res) => send(res, 200, await rulesService.options(req.institutionId as string))));
workflowRouter.get("/workflow/rules/runs", canRead, route(async (req, res) => send(res, 200, await rulesService.runs(req.institutionId as string, query(req, "rule")))));
workflowRouter.post("/workflow/rules", canCreate, route(async (req, res) => send(res, 201, await rulesService.save(actorOf(req), null, req.body))));
workflowRouter.put("/workflow/rules/:id", canUpdate, route(async (req, res) => send(res, 200, await rulesService.save(actorOf(req), req.params.id, req.body))));
workflowRouter.delete("/workflow/rules/:id", canDelete, route(async (req, res) => send(res, 200, await rulesService.remove(actorOf(req), req.params.id))));
