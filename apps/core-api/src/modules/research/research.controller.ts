import { NextFunction, Request, Response, Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { rawFile, sendBinary } from "../library/library.controller";
import { PAPER_TYPES, accessService, publicResearchService, researchService, researcherOf } from "./research.service";
import { socialService } from "./research-social.service";
import { callsService } from "./research-calls.service";

// Module 15 for everyone with an account: staff in the admin pages and students in the portal use
// the same routes. What each person may do comes from their permissions and any research blocks
// (see research.service); the module must be part of the institution's subscription.
export const researchRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");

const subscribed = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.modules.includes("research")) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Research Management is not part of this institution's subscription." });
};
const on = [subscribed];

researchRouter.get("/research/me", ...on, route(async (req, res) => send(res, 200, { ...(await researchService.me(await researcherOf(req))), paperTypes: PAPER_TYPES })));
researchRouter.get("/research/summary", ...on, route(async (req, res) => send(res, 200, await researchService.summary(await researcherOf(req)))));

researchRouter.post("/research/files", ...on, rawFile, route(async (req, res) => {
  send(res, 201, await researchService.uploadFile(await researcherOf(req), req.body, req.headers["x-file-name"]));
}));
researchRouter.get("/research/papers", ...on, route(async (req, res) => {
  send(res, 200, await researchService.list(await researcherOf(req), {
    search: query(req, "search"), field: query(req, "field"), type: query(req, "type"), mine: query(req, "mine") === "1", author: query(req, "author"),
    status: query(req, "status"), sort: query(req, "sort"),
  }));
}));
researchRouter.post("/research/papers", ...on, route(async (req, res) => send(res, 201, await researchService.create(await researcherOf(req), req.body))));
// All of one's own posted papers public (or private) at once.
researchRouter.post("/research/my/visibility", ...on, route(async (req, res) => send(res, 200, await researchService.setAllVisibility(await researcherOf(req), req.body))));
researchRouter.put("/research/my/page", ...on, route(async (req, res) => send(res, 200, await researchService.setAuthorPage(await researcherOf(req), req.body))));
researchRouter.get("/research/papers/:id", ...on, route(async (req, res) => send(res, 200, await researchService.get(await researcherOf(req), req.params.id))));
researchRouter.put("/research/papers/:id", ...on, route(async (req, res) => send(res, 200, await researchService.update(await researcherOf(req), req.params.id, req.body))));
// The reason may come in the body or as ?reason= (browsers' DELETE often has no body).
researchRouter.delete("/research/papers/:id", ...on, route(async (req, res) => {
  send(res, 200, await researchService.remove(await researcherOf(req), req.params.id, { reason: req.body?.reason ?? query(req, "reason") }));
}));
researchRouter.post("/research/papers/:id/visibility", ...on, route(async (req, res) => send(res, 200, await researchService.setVisibility(await researcherOf(req), req.params.id, req.body))));
researchRouter.post("/research/papers/:id/new-link", ...on, route(async (req, res) => send(res, 200, await researchService.newLink(await researcherOf(req), req.params.id))));
researchRouter.post("/research/papers/:id/block", ...on, route(async (req, res) => send(res, 200, await researchService.block(await researcherOf(req), req.params.id, req.body, true))));
researchRouter.post("/research/papers/:id/unblock", ...on, route(async (req, res) => send(res, 200, await researchService.block(await researcherOf(req), req.params.id, req.body, false))));
researchRouter.get("/research/papers/:id/file", ...on, route(async (req, res) => {
  sendBinary(res, await researchService.open(await researcherOf(req), req.params.id, query(req, "download") === "1"));
}));

// Public papers of every institution, for people who may read papers.
researchRouter.get("/research/platform/papers", ...on, route(async (req, res) => {
  send(res, 200, await researchService.platform(await researcherOf(req), {
    search: query(req, "search"), type: query(req, "type"), field: query(req, "field"), institution: query(req, "institution"), sort: query(req, "sort"),
  }));
}));
researchRouter.get("/research/platform/institutions", ...on, route(async (req, res) => send(res, 200, await researchService.platformInstitutions(await researcherOf(req)))));

// Likes, ratings and comments.
researchRouter.put("/research/papers/:id/like", ...on, route(async (req, res) => send(res, 200, await socialService.like(await researcherOf(req), req.params.id, true))));
researchRouter.delete("/research/papers/:id/like", ...on, route(async (req, res) => send(res, 200, await socialService.like(await researcherOf(req), req.params.id, false))));
researchRouter.put("/research/papers/:id/rating", ...on, route(async (req, res) => send(res, 200, await socialService.rate(await researcherOf(req), req.params.id, req.body?.rating))));
researchRouter.delete("/research/papers/:id/rating", ...on, route(async (req, res) => send(res, 200, await socialService.rate(await researcherOf(req), req.params.id, null))));
researchRouter.get("/research/papers/:id/comments", ...on, route(async (req, res) => send(res, 200, await socialService.comments(await researcherOf(req), req.params.id))));
researchRouter.post("/research/papers/:id/comments", ...on, route(async (req, res) => send(res, 201, await socialService.addComment(await researcherOf(req), req.params.id, req.body))));
researchRouter.put("/research/comments/:id", ...on, route(async (req, res) => send(res, 200, await socialService.editComment(await researcherOf(req), req.params.id, req.body))));
researchRouter.delete("/research/comments/:id", ...on, route(async (req, res) => send(res, 200, await socialService.removeComment(await researcherOf(req), req.params.id))));
researchRouter.post("/research/comments/:id/hide", ...on, route(async (req, res) => send(res, 200, await socialService.hideComment(await researcherOf(req), req.params.id, req.body, true))));
researchRouter.post("/research/comments/:id/show", ...on, route(async (req, res) => send(res, 200, await socialService.hideComment(await researcherOf(req), req.params.id, req.body, false))));

// Calls for collaborators: "I am researching this; who wants to work with me?"
researchRouter.get("/research/calls", ...on, route(async (req, res) => {
  send(res, 200, await callsService.list(await researcherOf(req), {
    scope: query(req, "scope"), status: query(req, "status"), search: query(req, "search"), field: query(req, "field"), sort: query(req, "sort"),
  }));
}));
researchRouter.post("/research/calls", ...on, route(async (req, res) => send(res, 201, await callsService.create(await researcherOf(req), req.body))));
researchRouter.get("/research/calls/:id", ...on, route(async (req, res) => send(res, 200, await callsService.get(await researcherOf(req), req.params.id, query(req, "view") === "1"))));
researchRouter.put("/research/calls/:id", ...on, route(async (req, res) => send(res, 200, await callsService.update(await researcherOf(req), req.params.id, req.body))));
researchRouter.delete("/research/calls/:id", ...on, route(async (req, res) => {
  send(res, 200, await callsService.remove(await researcherOf(req), req.params.id, { reason: req.body?.reason ?? query(req, "reason") }));
}));
researchRouter.post("/research/calls/:id/status", ...on, route(async (req, res) => send(res, 200, await callsService.setStatus(await researcherOf(req), req.params.id, req.body?.status))));
researchRouter.post("/research/calls/:id/block", ...on, route(async (req, res) => send(res, 200, await callsService.block(await researcherOf(req), req.params.id, req.body, true))));
researchRouter.post("/research/calls/:id/unblock", ...on, route(async (req, res) => send(res, 200, await callsService.block(await researcherOf(req), req.params.id, req.body, false))));
researchRouter.put("/research/calls/:id/join", ...on, route(async (req, res) => send(res, 200, await callsService.join(await researcherOf(req), req.params.id, req.body))));
researchRouter.delete("/research/calls/:id/join", ...on, route(async (req, res) => send(res, 200, await callsService.leave(await researcherOf(req), req.params.id))));
researchRouter.get("/research/calls/:id/interests", ...on, route(async (req, res) => send(res, 200, await callsService.interests(await researcherOf(req), req.params.id))));
researchRouter.post("/research/calls/:id/interests/:userId", ...on, route(async (req, res) => {
  send(res, 200, await callsService.decide(await researcherOf(req), req.params.id, req.params.userId, req.body?.status));
}));
researchRouter.get("/research/calls/:id/comments", ...on, route(async (req, res) => send(res, 200, await callsService.comments(await researcherOf(req), req.params.id))));
researchRouter.post("/research/calls/:id/comments", ...on, route(async (req, res) => send(res, 201, await callsService.addComment(await researcherOf(req), req.params.id, req.body))));
researchRouter.put("/research/call-comments/:id", ...on, route(async (req, res) => send(res, 200, await callsService.editComment(await researcherOf(req), req.params.id, req.body))));
researchRouter.delete("/research/call-comments/:id", ...on, route(async (req, res) => send(res, 200, await callsService.removeComment(await researcherOf(req), req.params.id))));
researchRouter.post("/research/call-comments/:id/hide", ...on, route(async (req, res) => send(res, 200, await callsService.hideComment(await researcherOf(req), req.params.id, req.body, true))));
researchRouter.post("/research/call-comments/:id/show", ...on, route(async (req, res) => send(res, 200, await callsService.hideComment(await researcherOf(req), req.params.id, req.body, false))));

// Access: who may read and post, and blocks.
researchRouter.get("/research/access", ...on, route(async (req, res) => {
  send(res, 200, await accessService.people(await researcherOf(req), { search: query(req, "search"), kind: query(req, "kind") }));
}));
researchRouter.post("/research/access/rights", ...on, route(async (req, res) => send(res, 200, await accessService.setRights(await researcherOf(req), req.body))));
researchRouter.post("/research/access/:userId/block", ...on, route(async (req, res) => send(res, 200, await accessService.block(await researcherOf(req), req.params.userId, req.body))));
researchRouter.delete("/research/access/:userId/block/:scope", ...on, route(async (req, res) => {
  send(res, 200, await accessService.unblock(await researcherOf(req), req.params.userId, req.params.scope));
}));

// ---- Public: a paper's link and an author's page, no sign-in ------------------------------------

export const researchPublicRouter = Router();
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
researchPublicRouter.get("/public/research/p/:token", limited, route(async (req, res) => send(res, 200, await publicResearchService.paper(req.params.token))));
researchPublicRouter.get("/public/research/p/:token/file", limited, route(async (req, res) => {
  sendBinary(res, await publicResearchService.file(req.params.token, query(req, "download") === "1"));
}));
researchPublicRouter.get("/public/research/a/:token", limited, route(async (req, res) => send(res, 200, await publicResearchService.author(req.params.token))));
