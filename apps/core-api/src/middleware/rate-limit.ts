import { NextFunction, Request, Response } from "express";

// For addresses that work without signing in: so many requests a minute from one place.
export const perMinute = (most: number) => {
  const hits = new Map<string, { count: number; since: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    const entry = hits.get(key);
    if (!entry || now - entry.since > 60_000) hits.set(key, { count: 1, since: now });
    else if (++entry.count > most) return void res.status(429).json({ success: false, statusCode: 429, error: "Too many requests. Try again in a minute." });
    if (hits.size > 10_000) for (const [ip, item] of hits) if (now - item.since > 60_000) hits.delete(ip);
    next();
  };
};
