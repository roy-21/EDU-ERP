import { NextFunction, Request, Response, Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { portfolioService } from "./portfolio.service";

// The public digital CV: no sign-in. Only what the student chose to share is ever returned.
export const publicProfileRouter = Router();

// A simple limit per address, so the page cannot be used to probe permanent IDs in bulk.
const hits = new Map<string, { count: number; since: number }>();
const WINDOW_MS = 60_000;
const LIMIT = 60;
const limited = (req: Request, res: Response, next: NextFunction) => {
  const now = Date.now();
  const key = req.ip || "unknown";
  const entry = hits.get(key);
  if (!entry || now - entry.since > WINDOW_MS) hits.set(key, { count: 1, since: now });
  else if (++entry.count > LIMIT) return void res.status(429).json({ success: false, statusCode: 429, error: "Too many requests. Try again in a minute." });
  if (hits.size > 10_000) for (const [ip, item] of hits) if (now - item.since > WINDOW_MS) hits.delete(ip);
  next();
};
const key = (req: Request) => (typeof req.query.k === "string" ? req.query.k : "");

publicProfileRouter.get("/public/students/:permanentId", limited, route(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  send(res, 200, await portfolioService.publicProfile(req.params.permanentId, key(req)));
}));

publicProfileRouter.get("/public/students/:permanentId/evidence/:id", limited, route(async (req, res) => {
  const file = await portfolioService.publicEvidence(req.params.permanentId, key(req), req.params.id);
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Disposition", `inline; filename="${file.fileName.replace(/"/g, "")}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.send(file.content);
}));
