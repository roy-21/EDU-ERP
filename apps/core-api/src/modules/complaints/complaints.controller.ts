import { Request, Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { APPROVE_ATTENDANCE, complaintsService, CORRECT_ATTENDANCE, HANDLE, Staff, VIEW } from "./complaints.service";

// The office's side of complaints (module "objection"). Guardians and students use /portal/complaints.
export const complaintsRouter = Router();

const canView = requirePermissionKey(VIEW, HANDLE);
const canHandle = requirePermissionKey(HANDLE);

export const staffOf = (req: Request): Staff => ({
  institutionId: req.institutionId as string,
  userId: req.user!.userId,
  email: req.user!.email || "",
  name: req.user!.fullName || req.user!.username || "Staff",
  permissions: req.user!.permissions || [],
  role: req.user!.role,
  linkedType: req.user!.linkedType || null,
  linkedId: req.user!.linkedId || null,
});

complaintsRouter.get("/complaints", canView, route(async (req, res) => send(res, 200, await complaintsService.list(staffOf(req), req.query))));
complaintsRouter.get("/complaints/summary", canView, route(async (req, res) => send(res, 200, await complaintsService.summary(staffOf(req)))));
complaintsRouter.get("/complaints/handlers", canView, route(async (req, res) => send(res, 200, await complaintsService.handlers(req.institutionId as string))));
complaintsRouter.get("/complaints/:id", canView, route(async (req, res) => send(res, 200, await complaintsService.detail(staffOf(req), String(req.params.id)))));
complaintsRouter.post("/complaints/:id/replies", canHandle, route(async (req, res) => send(res, 201, await complaintsService.reply(staffOf(req), String(req.params.id), req.body))));
complaintsRouter.put("/complaints/:id/status", canHandle, route(async (req, res) => send(res, 200, await complaintsService.setStatus(staffOf(req), String(req.params.id), req.body))));
complaintsRouter.put("/complaints/:id/assignee", canHandle, route(async (req, res) => send(res, 200, await complaintsService.assign(staffOf(req), String(req.params.id), req.body?.userId))));
complaintsRouter.put("/complaints/:id/priority", canHandle, route(async (req, res) => send(res, 200, await complaintsService.setPriority(staffOf(req), String(req.params.id), req.body?.priority))));
complaintsRouter.put("/complaints/:id/due", canHandle, route(async (req, res) => send(res, 200, await complaintsService.setDue(staffOf(req), String(req.params.id), req.body?.dueOn))));
complaintsRouter.post("/complaints/:id/correct-attendance", canHandle, requirePermissionKey(CORRECT_ATTENDANCE, APPROVE_ATTENDANCE), route(async (req, res) => {
  send(res, 200, await complaintsService.correctAttendance(staffOf(req), String(req.params.id), req.body));
}));
