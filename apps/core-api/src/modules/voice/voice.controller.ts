import { NextFunction, Request, Response, Router } from "express";
import { config } from "../../config/environment";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { fail } from "../academics/academics.common";
import { staffOf } from "../complaints/complaints.controller";
import { callbacksService, MANAGE_CALLBACKS } from "./callbacks.service";

// Call history and test calls go to the Voice & Message Assistant Backend; only people who run
// module 32 may use them.
const canSeeCalls = requirePermissionKey("voice-ai.view_analytics", "voice-ai.manage_escalations");

export const voiceGatewayRouter = Router();

// Retrieve Call History from Voice Backend
voiceGatewayRouter.get("/voice/calls", canSeeCalls, async (req: Request, res: Response): Promise<void> => {
  try {
    const institutionId = req.institutionId || "inst-001";
    const voiceRes = await fetch(`${config.voiceApiUrl}/voice/calls/history?institution_id=${institutionId}&limit=50`, {
      method: "GET",
      headers: {
        "X-Service-Token": config.serviceSecretVoice,
        "X-Institution-Id": institutionId
      }
    });

    if (!voiceRes.ok) {
      const errText = await voiceRes.text();
      res.status(voiceRes.status).json({ success: false, statusCode: voiceRes.status, error: `Voice Service Error: ${errText}` });
      return;
    }

    const data = await voiceRes.json();
    res.status(200).json({ success: true, statusCode: 200, data: data.data || [] });
  } catch (err: any) {
    console.error("Voice Calls Gateway Error:", err);
    res.status(502).json({ success: false, statusCode: 502, error: `Failed to connect to Voice Backend: ${err.message}` });
  }
});

// Trigger Call Simulation via Voice Backend
voiceGatewayRouter.post("/voice/simulate", canSeeCalls, async (req: Request, res: Response): Promise<void> => {
  try {
    const institutionId = req.institutionId || "inst-001";
    const { callerPhone, callerName, channel, messages } = req.body;

    const payload = {
      institution_id: institutionId,
      // No made-up number: a call-back request from a test call would ring a stranger.
      caller_phone: callerPhone || "",
      caller_name: callerName || "Guardian",
      channel: channel || "TWILIO",
      messages: messages || ["Hello, I need information."]
    };

    const voiceRes = await fetch(`${config.voiceApiUrl}/voice/simulate/call`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Token": config.serviceSecretVoice,
        "X-Institution-Id": institutionId
      },
      body: JSON.stringify(payload)
    });

    if (!voiceRes.ok) {
      const errText = await voiceRes.text();
      res.status(voiceRes.status).json({ success: false, statusCode: voiceRes.status, error: `Voice Service Error: ${errText}` });
      return;
    }

    const data = await voiceRes.json();
    res.status(200).json({ success: true, statusCode: 200, data: data.data });
  } catch (err: any) {
    console.error("Voice Simulate Gateway Error:", err);
    res.status(502).json({ success: false, statusCode: 502, error: `Failed to connect to Voice Backend: ${err.message}` });
  }
});

// Call-back requests: the phone assistant leaves them, the office rings the callers back.
voiceGatewayRouter.post("/voice/callbacks", route(async (req, res) => {
  if (req.user?.role !== "SERVICE_INTERNAL") fail(403, "Only the voice assistant leaves call-back requests here.");
  send(res, 201, await callbacksService.request(req.institutionId as string, req.body));
}));

// The assistant's own token is for leaving requests, not for reading callers' numbers.
const staffOnly = [requirePermissionKey(MANAGE_CALLBACKS), (req: Request, res: Response, next: NextFunction): void => {
  if (req.user?.role !== "SERVICE_INTERNAL") return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Call-back requests are handled by signed-in staff." });
}];
voiceGatewayRouter.get("/voice/callbacks", staffOnly, route(async (req, res) => send(res, 200, await callbacksService.list(staffOf(req), req.query))));
voiceGatewayRouter.post("/voice/callbacks/:id/actions", staffOnly, route(async (req, res) => {
  send(res, 200, await callbacksService.act(staffOf(req), String(req.params.id), req.body));
}));
