import { NextFunction, Request, Response, Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { feePaymentsService } from "./finance-online.service";

// bKash sends the payer's browser back here after a fee payment; the secret in the address ties it
// to one checkout, and the result page is read with the same secret. No sign-in needed.
export const financePublicRouter = Router();

const hits = new Map<string, { count: number; since: number }>();
const limited = (req: Request, res: Response, next: NextFunction) => {
  const now = Date.now();
  const key = req.ip || "unknown";
  const entry = hits.get(key);
  if (!entry || now - entry.since > 60_000) hits.set(key, { count: 1, since: now });
  else if (++entry.count > 120) return void res.status(429).json({ success: false, statusCode: 429, error: "Too many requests. Try again in a minute." });
  if (hits.size > 10_000) for (const [ip, item] of hits) if (now - item.since > 60_000) hits.delete(ip);
  next();
};

financePublicRouter.get("/public/finance/bkash/callback/:secret", limited, route(async (req, res) => {
  res.redirect(302, await feePaymentsService.handleCallback(req.params.secret, req.query as any));
}));
financePublicRouter.get("/public/finance/payment/:secret", limited, route(async (req, res) => send(res, 200, await feePaymentsService.result(req.params.secret))));
