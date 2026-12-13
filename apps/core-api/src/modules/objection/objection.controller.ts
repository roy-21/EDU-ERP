import { Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { staffOf } from "../complaints/complaints.controller";
import { complaintsService, HANDLE, VIEW } from "../complaints/complaints.service";

// The voice assistant's door into the grievance cell. A case opened during a call becomes a real case
// (source VOICE_AI) that the office reads under "AI notices"; everything else about cases lives at
// /complaints (office) and /portal/complaints (guardians and students).
export const objectionRouter = Router();

objectionRouter.get("/objections", requirePermissionKey(VIEW, HANDLE), route(async (req, res) => {
  const { complaints } = await complaintsService.list(staffOf(req), { source: "VOICE_AI" });
  send(res, 200, complaints);
}));

objectionRouter.post("/objections", route(async (req, res) => {
  if (req.user?.role !== "SERVICE_INTERNAL") {
    res.status(403).json({ success: false, statusCode: 403, error: "Only the voice assistant opens cases here. Guardians and students use the portal." });
    return;
  }
  const data = await complaintsService.fromVoice(req.institutionId as string, req.body);
  res.status(201).json({ success: true, statusCode: 201, data, message: "Case registered and the grievance cell is told." });
}));
