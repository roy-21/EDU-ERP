import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { route, send } from "../hostel/hostel.common";
import { fail } from "../academics/academics.common";
import { digitalService, oaiService, tenantByCode } from "./library-digital.service";
import { sendBinary } from "./library.controller";
import { Viewer, engagementService, platformService, publicItem } from "./library-engagement.service";
import { finePaymentsService } from "./library-payments.service";
import { receiptsService } from "./library-receipts.service";

// The open-access face of an institution's repository: no sign-in, only published items the library
// made public, and an OAI-PMH endpoint so aggregators and search engines can harvest them.
export const libraryPublicRouter = Router();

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

const publicReader = async (req: Request) => {
  const tenant = await tenantByCode(req.params.code);
  const { rows } = await postgresService.query("SELECT 1 FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id = 'library' AND status = 'ACTIVE'", [tenant.id]);
  if (!rows[0]) fail(404, "This institution has no public repository.");
  return { tenant, reader: { kind: "PUBLIC" as const, institutionId: tenant.id } };
};
const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");

// The platform-wide library, for anyone: public e-books and repository items of every institution.
// Printed books (pictures, where they are kept) are for signed-in readers only, under /library and /portal. (Declared before the per-institution
// routes, so "platform" is never read as an institution code.)
const anyone: Viewer = { reader: { kind: "PUBLIC", institutionId: "" } };
libraryPublicRouter.get("/public/library/platform/institutions", limited, route(async (_req, res) => send(res, 200, await platformService.institutions())));
libraryPublicRouter.get("/public/library/platform/items", limited, route(async (req, res) => {
  send(res, 200, await platformService.items({ search: query(req, "search"), collection: query(req, "collection"), type: query(req, "type"),
    institution: query(req, "institution"), sort: query(req, "sort"), page: query(req, "page") }));
}));
libraryPublicRouter.get("/public/library/engagement/:kind/:id", limited, route(async (req, res) => send(res, 200, await engagementService.view(anyone, req.params.kind, req.params.id))));
libraryPublicRouter.post("/public/library/engagement/DIGITAL/:id/ping", limited, route(async (req, res) => {
  send(res, 200, await engagementService.ping(anyone, req.params.id, req.body?.session, req.body?.leaving === true));
}));

// bKash sends the reader's browser back here after a fine payment; the secret in the address ties it
// to one checkout. The result page and its receipt are reached with the same secret.
libraryPublicRouter.get("/public/library/bkash/callback/:secret", limited, route(async (req, res) => {
  res.redirect(302, await finePaymentsService.handleCallback(req.params.secret, req.query as any));
}));
libraryPublicRouter.get("/public/library/payment/:secret", limited, route(async (req, res) => send(res, 200, await finePaymentsService.result(req.params.secret))));
libraryPublicRouter.get("/public/library/payment/:secret/receipt.pdf", limited, route(async (req, res) => {
  sendBinary(res, await receiptsService.paymentReceipt(await finePaymentsService.byCallbackRow(req.params.secret)));
}));

libraryPublicRouter.get("/public/library/:code/items", limited, route(async (req, res) => {
  const { tenant, reader } = await publicReader(req);
  const items = await digitalService.list(reader, { collection: query(req, "collection"), search: query(req, "search"), type: query(req, "type") });
  send(res, 200, { institution: { name: tenant.name, code: tenant.code }, items: items.map(publicItem) });
}));
libraryPublicRouter.get("/public/library/:code/items/:id", limited, route(async (req, res) => {
  const { tenant, reader } = await publicReader(req);
  send(res, 200, { institution: { name: tenant.name, code: tenant.code }, item: publicItem(await digitalService.get(reader, req.params.id)) });
}));
libraryPublicRouter.get("/public/library/:code/items/:id/file", limited, route(async (req, res) => {
  const { reader } = await publicReader(req);
  sendBinary(res, await digitalService.open(reader, req.params.id, query(req, "download") === "1"));
}));
libraryPublicRouter.get("/public/library/:code/oai", limited, route(async (req, res) => {
  const base = `${req.protocol}://${req.get("host")}${req.baseUrl}${req.path}`;
  const site = (process.env.APP_PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "");
  const params = Object.fromEntries(Object.entries(req.query).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const body = await oaiService.handle(req.params.code, params, base, (id) => `${site}/repository/${encodeURIComponent(req.params.code)}/${id}`);
  res.setHeader("Content-Type", "text/xml; charset=utf-8");
  res.send(body);
}));
