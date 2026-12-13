import express, { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { has, myTeacherId } from "../academics/academics.common";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { sendBinary } from "../library/library.controller";
import { portalUser, subjectOf } from "../portal/portal.controller";
import { Looker, MAX_DOCUMENT_FILE, documentService } from "./document.service";

// Module 22. document.read opens departments' and office files; document.view_people also opens the
// personal documents of students and teachers. A teacher always sees what is shared with them.
export const documentRouter = Router();
const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const create = requirePermissionKey("document.create");
const update = requirePermissionKey("document.update");

const lookerOf = async (req: Request): Promise<Looker> => ({
  institutionId: req.institutionId as string, general: has(req, "document.read"), people: has(req, "document.view_people"), teacherId: await myTeacherId(req),
});
const staff = (req: Request, res: Response, next: NextFunction) =>
  ["STUDENT", "GUARDIAN"].includes(req.user?.role || "") || !req.user?.modules.includes("document")
    ? void res.status(403).json({ success: false, statusCode: 403, error: "You do not have permission to see documents." }) : next();

const parse = express.raw({ type: () => true, limit: MAX_DOCUMENT_FILE + 1024 });
const rawFile = (req: Request, res: Response, next: NextFunction) =>
  parse(req, res, (err?: any) => (err ? void res.status(err.type === "entity.too.large" ? 413 : 400).json({ success: false, statusCode: 413, error: err.type === "entity.too.large" ? "The file must be 20 MB or smaller." : "The upload could not be read." }) : next()));

documentRouter.get("/documents/summary", staff, route(async (req, res) => send(res, 200, await documentService.summary(await lookerOf(req)))));
documentRouter.get("/documents/owners", create, route(async (req, res) => {
  const kind = word(req.query.kind);
  send(res, 200, ["STUDENT", "TEACHER"].includes(kind) && !has(req, "document.view_people") ? [] : await documentService.owners(req.institutionId as string, kind, word(req.query.search)));
}));
documentRouter.get("/documents", staff, route(async (req, res) => send(res, 200, await documentService.list(await lookerOf(req), {
  ownerKind: word(req.query.ownerKind), ownerId: word(req.query.ownerId), search: word(req.query.search), category: word(req.query.category), archived: req.query.archived === "1", expiring: req.query.expiring === "1",
}))));
documentRouter.post("/documents", create, rawFile, route(async (req, res) => send(res, 201, await documentService.create(actorOf(req), await lookerOf(req), req.query, req.body, req.headers["x-file-name"]))));
documentRouter.get("/documents/:id", staff, route(async (req, res) => send(res, 200, await documentService.get(await lookerOf(req), req.params.id))));
documentRouter.put("/documents/:id", update, route(async (req, res) => send(res, 200, await documentService.update(actorOf(req), await lookerOf(req), req.params.id, req.body))));
documentRouter.post("/documents/:id/versions", update, rawFile, route(async (req, res) =>
  send(res, 201, await documentService.addVersion(actorOf(req), await lookerOf(req), req.params.id, req.body, req.headers["x-file-name"], word(req.query.note)))));
documentRouter.post("/documents/:id/versions/:version/restore", update, route(async (req, res) => send(res, 200, await documentService.restore(actorOf(req), await lookerOf(req), req.params.id, Number(req.params.version) || 0))));
documentRouter.post("/documents/:id/archive", update, route(async (req, res) => send(res, 200, await documentService.archive(actorOf(req), await lookerOf(req), req.params.id, req.body))));
documentRouter.delete("/documents/:id", requirePermissionKey("document.delete"), route(async (req, res) => send(res, 200, await documentService.remove(actorOf(req), await lookerOf(req), req.params.id))));
documentRouter.get("/documents/:id/file", staff, route(async (req, res) => sendBinary(res, await documentService.file(actorOf(req), await lookerOf(req), req.params.id, Number(req.query.version) || null))));

const studentIdOf = async (req: Request): Promise<string> =>
  (await postgresService.query("SELECT id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [req.institutionId, await subjectOf(req)])).rows[0]?.id || "";
documentRouter.get("/portal/documents", portalUser, route(async (req, res) => send(res, 200, await documentService.ofStudent(await studentIdOf(req)))));
documentRouter.get("/portal/documents/:id/file", portalUser, route(async (req, res) => sendBinary(res, await documentService.fileOfStudent(await studentIdOf(req), req.params.id))));
