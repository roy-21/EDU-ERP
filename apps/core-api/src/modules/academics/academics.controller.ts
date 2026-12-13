import { admissionApproval } from "./admission-approval.service";
import { NextFunction, Request, Response, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { postgresService } from "../../database/postgres";
import { fail, has, inTx } from "./academics.common";
import {
  admissionSettingsService, findDuplicates, identityEvents, identityView, noteSensitiveView, registry, studentDocumentsService, verificationGaps, verifyStudent,
} from "./student-registry.service";
import { studentsService, teachersService } from "./people.service";
import { promotionRulesService, promotionService, studentHistory } from "./promotion.service";
import { otherInstitutions, transfersService } from "./transfer.service";
import { healthService, lifelongService, noteHealthView } from "./lifelong.service";
import { portfolioService } from "./portfolio.service";
import { STRUCTURE_KINDS, structureService } from "./structure.service";
import { attendanceService, classesService, examsService } from "./teaching.service";

export const academicsRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");

// Lists used in many screens can be read by anyone who works with any academic module.
const canReadStructure = requirePermissionKey("institution.read", "classroom.read", "student.read", "teacher.read", "attendance.read", "examination.read");

// Classes are scheduling (classroom); the rest of the structure is institution setup.
const writePermission = (action: "create" | "update" | "delete") => (req: Request, res: Response, next: NextFunction) =>
  requirePermissionKey(`${req.params.kind === "classes" ? "classroom" : "institution"}.${action}`)(req, res, next);

const knownKind = (req: Request, _res: Response, next: NextFunction) => {
  if (!STRUCTURE_KINDS.includes(req.params.kind)) return next("route");
  next();
};

academicsRouter.get("/academics/:kind", knownKind, canReadStructure, route(async (req, res) => {
  send(res, 200, await structureService.list(req.institutionId as string, req.params.kind));
}));

academicsRouter.post("/academics/:kind", knownKind, writePermission("create"), route(async (req, res) => {
  send(res, 201, await structureService.create(actorOf(req), req.params.kind, req.body));
}));

academicsRouter.put("/academics/:kind/:id", knownKind, writePermission("update"), route(async (req, res) => {
  send(res, 200, await structureService.update(actorOf(req), req.params.kind, req.params.id, req.body));
}));

academicsRouter.delete("/academics/:kind/:id", knownKind, writePermission("delete"), route(async (req, res) => {
  send(res, 200, await structureService.remove(actorOf(req), req.params.kind, req.params.id));
}));

// ---- Teachers -----------------------------------------------------------------------

academicsRouter.get("/teachers", requirePermissionKey("teacher.read"), route(async (req, res) => {
  send(res, 200, await teachersService.list(req.institutionId as string, { search: query(req, "search"), departmentId: query(req, "departmentId"), status: query(req, "status") }));
}));

academicsRouter.get("/teachers/:id", requirePermissionKey("teacher.read"), route(async (req, res) => {
  send(res, 200, await teachersService.get(req.institutionId as string, req.params.id));
}));

academicsRouter.post("/teachers", requirePermissionKey("teacher.create"), route(async (req, res) => {
  send(res, 201, await teachersService.create(actorOf(req), req.body));
}));

academicsRouter.put("/teachers/:id", requirePermissionKey("teacher.update"), route(async (req, res) => {
  send(res, 200, await teachersService.update(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/teachers/:id/account", requirePermissionKey("teacher.update"), route(async (req, res) => {
  send(res, 201, await teachersService.createAccount(actorOf(req), req.params.id));
}));

// ---- Students -----------------------------------------------------------------------

academicsRouter.get("/students", requirePermissionKey("student.read"), route(async (req, res) => {
  send(res, 200, await studentsService.list(req.institutionId as string, {
    search: query(req, "search"), programId: query(req, "programId"), sectionId: query(req, "sectionId"), status: query(req, "status"), identity: query(req, "identity"),
  }));
}));

// ---- Admission form and the student registry --------------------------------------------

academicsRouter.get("/students/admission-form", requirePermissionKey("student.read", "student.create", "student.update"), route(async (req, res) => {
  send(res, 200, await admissionSettingsService.get(req.institutionId as string));
}));

academicsRouter.put("/students/admission-form", requirePermissionKey("student.manage_admission_form"), route(async (req, res) => {
  send(res, 200, await admissionSettingsService.save(actorOf(req), req.body));
}));

// Checks a child against the registry while the admission form is filled in.
academicsRouter.post("/students/check-duplicates", requirePermissionKey("student.create", "student.update"), route(async (req, res) => {
  const values = registry.identityValues({ fullName: req.body?.fullName || "-", ...req.body }, null, true);
  try {
    await findDuplicates(postgresService, req.institutionId as string, values, typeof req.body?.excludeIdentityId === "string" ? req.body.excludeIdentityId : null, false);
    send(res, 200, { clear: true });
  } catch (err: any) {
    if (!err?.details) throw err;
    send(res, 200, { clear: false, message: err.message, ...err.details });
  }
}));

academicsRouter.post("/students/move", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 200, await studentsService.move(actorOf(req), req.body));
}));

// The full record: profile, guardian accounts, attendance and published results.
academicsRouter.get("/students/:id", requirePermissionKey("student.read"), route(async (req, res) => {
  const institutionId = req.institutionId as string;
  const student = await studentsService.get(institutionId, req.params.id);
  const actor = actorOf(req);
  const canSee = has(req, "student.view_sensitive");
  const enrollment = (await postgresService.query("SELECT * FROM acad_students WHERE id = $1", [student.id])).rows[0];
  const identityRow = enrollment.identity_id
    ? (await postgresService.query("SELECT * FROM student_identities WHERE id = $1", [enrollment.identity_id])).rows[0]
    : await inTx((tx) => studentsService.identityFor(tx, actor, enrollment));
  const [attendance, transcript, guardians, documents, missing, custom, enrollmentHistory, transfer, elsewhere] = await Promise.all([
    attendanceService.studentSummary(institutionId, student.id),
    examsService.transcript(institutionId, student.id),
    studentsService.guardianAccounts(institutionId, student.studentNo),
    studentDocumentsService.list(institutionId, identityRow.id, canSee),
    verificationGaps(postgresService, institutionId, identityRow, enrollment),
    admissionSettingsService.customForm(institutionId),
    studentHistory(institutionId, student.id),
    transfersService.ofStudent(institutionId, student.id),
    otherInstitutions(institutionId, identityRow.id),
  ]);
  if (canSee) await noteSensitiveView(actor, identityRow.id);
  const canSeeHistory = has(req, "student.update", "student.verify", "student.view_sensitive");
  send(res, 200, {
    student, attendance, transcript, guardians, enrollmentHistory, transfer, otherInstitutions: elsewhere,
    identity: identityView(identityRow, canSee),
    documents: documents.documents,
    hiddenDocuments: documents.hiddenCount,
    verification: { ready: missing.length === 0 && identityRow.status !== "VERIFIED", missing },
    admission: {
      rollNo: enrollment.roll_no, previousEducation: enrollment.previous_education || [], customAnswers: enrollment.custom_answers || {},
      customFields: custom?.fields || [],
    },
    history: canSeeHistory ? await identityEvents(identityRow.id) : null,
  });
}));

academicsRouter.post("/students", requirePermissionKey("student.create"), route(async (req, res) => {
  // Admits at once, or sends the form for approval where the institution wants that first.
  const result: any = await admissionApproval.admit(actorOf(req), req.body);
  send(res, result.approval ? 202 : 201, result);
}));

academicsRouter.put("/students/:id", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 200, await studentsService.update(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/verify", requirePermissionKey("student.verify"), route(async (req, res) => {
  send(res, 200, await verifyStudent(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/documents", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 201, await studentDocumentsService.upload(actorOf(req), req.params.id, req.body));
}));

academicsRouter.get("/students/:id/documents/:documentId", requirePermissionKey("student.read"), route(async (req, res) => {
  send(res, 200, await studentDocumentsService.read(actorOf(req), req.params.id, req.params.documentId, has(req, "student.view_sensitive")));
}));

academicsRouter.delete("/students/:id/documents/:documentId", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 200, await studentDocumentsService.remove(actorOf(req), req.params.id, req.params.documentId, has(req, "student.verify")));
}));

academicsRouter.post("/students/:id/status", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 200, await studentsService.setStatus(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/account", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 201, await studentsService.createAccount(actorOf(req), req.params.id));
}));

academicsRouter.post("/students/:id/guardian-account", requirePermissionKey("student.update"), route(async (req, res) => {
  send(res, 201, await studentsService.createGuardianAccount(actorOf(req), req.params.id));
}));

// ---- Lifelong record and health -----------------------------------------------------------

const identityOfStudent = async (institutionId: string, studentId: string) => {
  const { rows } = await postgresService.query("SELECT identity_id FROM acad_students WHERE institution_id = $1 AND (id = $2 OR LOWER(student_no) = LOWER($2))", [institutionId, studentId]);
  if (!rows[0]?.identity_id) fail(404, "Student not found.");
  return rows[0].identity_id as string;
};

academicsRouter.get("/students/:id/lifelong", requirePermissionKey("student.read"), route(async (req, res) => {
  const actor = actorOf(req);
  const identityId = await identityOfStudent(actor.institutionId, req.params.id);
  const canHealth = has(req, "student.health");
  const record = await lifelongService.record(identityId, { institutionId: actor.institutionId, owner: false, canHealth, canFinance: has(req, "finance.read"), actor,
    school: typeof req.query.school === "string" ? req.query.school : null });
  if (canHealth) await noteHealthView(actor, identityId);
  send(res, 200, record);
}));

academicsRouter.put("/students/:id/health/profile", requirePermissionKey("student.health"), route(async (req, res) => {
  send(res, 200, await healthService.saveProfile(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/health/vaccinations", requirePermissionKey("student.health"), route(async (req, res) => {
  send(res, 201, await healthService.addVaccination(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/health/checkups", requirePermissionKey("student.health"), route(async (req, res) => {
  send(res, 201, await healthService.addCheckup(actorOf(req), req.params.id, req.body));
}));

academicsRouter.delete("/students/:id/health/:kind/:entryId", requirePermissionKey("student.health"), route(async (req, res) => {
  if (!["vaccinations", "checkups"].includes(req.params.kind)) fail(404, "Unknown health record.");
  send(res, 200, await healthService.remove(actorOf(req), req.params.id, req.params.kind as "vaccinations" | "checkups", req.params.entryId));
}));

// ---- Skills and portfolio (the institution's side) ---------------------------------------

academicsRouter.get("/students/:id/portfolio", requirePermissionKey("student.read"), route(async (req, res) => {
  send(res, 200, await portfolioService.forStudent(req.institutionId as string, req.params.id));
}));

academicsRouter.post("/students/:id/portfolio/items", requirePermissionKey("student.verify_portfolio"), route(async (req, res) => {
  send(res, 201, await portfolioService.addByInstitution(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/portfolio/items/:itemId/verify", requirePermissionKey("student.verify_portfolio"), route(async (req, res) => {
  send(res, 200, await portfolioService.verify(actorOf(req), req.params.id, req.params.itemId, req.body));
}));

academicsRouter.get("/students/:id/portfolio/evidence/:evidenceId", requirePermissionKey("student.read"), route(async (req, res) => {
  send(res, 200, await portfolioService.evidenceForStaff(req.institutionId as string, req.params.id, req.params.evidenceId));
}));

// ---- Transfers between institutions -----------------------------------------------------

academicsRouter.post("/students/:id/transfer-out", requirePermissionKey("student.transfer"), route(async (req, res) => {
  send(res, 201, await transfersService.requestOut(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/students/:id/transfer-code", requirePermissionKey("student.transfer"), route(async (req, res) => {
  send(res, 201, await transfersService.issueCode(actorOf(req), req.params.id));
}));

academicsRouter.get("/transfers", requirePermissionKey("student.transfer", "student.create"), route(async (req, res) => {
  send(res, 200, await transfersService.list(actorOf(req)));
}));

academicsRouter.get("/registry/lookup", requirePermissionKey("student.create", "student.transfer"), route(async (req, res) => {
  send(res, 200, await transfersService.lookup(actorOf(req), query(req, "permanentId")));
}));

academicsRouter.post("/registry/access", requirePermissionKey("student.create"), route(async (req, res) => {
  send(res, 200, await transfersService.requestAccess(actorOf(req), req.body));
}));

academicsRouter.post("/registry/access-requests/:id/decide", requirePermissionKey("student.transfer"), route(async (req, res) => {
  send(res, 200, await transfersService.decideRequest(actorOf(req), req.params.id, req.body));
}));

academicsRouter.post("/registry/access-requests/:id/withdraw", requirePermissionKey("student.create"), route(async (req, res) => {
  send(res, 200, await transfersService.withdrawRequest(actorOf(req), req.params.id));
}));

academicsRouter.get("/registry/students/:permanentId", requirePermissionKey("student.create", "student.transfer"), route(async (req, res) => {
  send(res, 200, await transfersService.record(actorOf(req), req.params.permanentId));
}));

academicsRouter.get("/registry/students/:permanentId/documents/:documentId", requirePermissionKey("student.create", "student.transfer"), route(async (req, res) => {
  send(res, 200, await transfersService.document(actorOf(req), req.params.permanentId, req.params.documentId));
}));

// ---- Promotion -----------------------------------------------------------------------

academicsRouter.get("/promotions/rules", requirePermissionKey("student.promote", "student.read"), route(async (req, res) => {
  send(res, 200, await promotionRulesService.list(req.institutionId as string));
}));

academicsRouter.put("/promotions/rules", requirePermissionKey("student.promote"), route(async (req, res) => {
  send(res, 200, await promotionRulesService.save(actorOf(req), req.body));
}));

academicsRouter.get("/promotions/sections/:id", requirePermissionKey("student.promote"), route(async (req, res) => {
  send(res, 200, await promotionService.preview(req.institutionId as string, req.params.id));
}));

academicsRouter.post("/promotions/sections/:id/apply", requirePermissionKey("student.promote"), route(async (req, res) => {
  send(res, 200, await promotionService.apply(actorOf(req), req.params.id, req.body));
}));

// ---- Teaching: attendance and exams ---------------------------------------------------

academicsRouter.get("/teaching/classes", requirePermissionKey("attendance.read", "attendance.create", "examination.read", "examination.create"), route(async (req, res) => {
  send(res, 200, await classesService.mine(req, query(req, "for") === "exams" ? "examination.approve" : "attendance.approve"));
}));

academicsRouter.get("/attendance/classes/:id/sheet", requirePermissionKey("attendance.read", "attendance.create"), route(async (req, res) => {
  send(res, 200, await attendanceService.sheet(req, req.params.id, query(req, "date"), query(req, "slot")));
}));

academicsRouter.post("/attendance/classes/:id", requirePermissionKey("attendance.create", "attendance.update"), route(async (req, res) => {
  send(res, 200, await attendanceService.save(req, req.params.id, req.body));
}));

academicsRouter.get("/attendance/classes/:id/report", requirePermissionKey("attendance.read", "attendance.create"), route(async (req, res) => {
  send(res, 200, await attendanceService.classReport(req, req.params.id));
}));

academicsRouter.get("/exams", requirePermissionKey("examination.read"), route(async (req, res) => {
  send(res, 200, await examsService.list(req.institutionId as string, query(req, "sessionId")));
}));

academicsRouter.post("/exams", requirePermissionKey("examination.approve"), route(async (req, res) => {
  send(res, 201, await examsService.create(actorOf(req), req.body));
}));

academicsRouter.put("/exams/:id", requirePermissionKey("examination.approve"), route(async (req, res) => {
  send(res, 200, await examsService.update(actorOf(req), req.params.id, req.body));
}));

academicsRouter.delete("/exams/:id", requirePermissionKey("examination.approve"), route(async (req, res) => {
  send(res, 200, await examsService.remove(actorOf(req), req.params.id));
}));

academicsRouter.get("/exams/classes/:id/assessments", requirePermissionKey("examination.read", "examination.create"), route(async (req, res) => {
  send(res, 200, await examsService.classAssessments(req, req.params.id));
}));

academicsRouter.get("/exams/assessments/:id", requirePermissionKey("examination.read", "examination.create"), route(async (req, res) => {
  send(res, 200, await examsService.marksSheet(req, req.params.id));
}));

academicsRouter.put("/exams/assessments/:id/marks", requirePermissionKey("examination.create", "examination.update"), route(async (req, res) => {
  send(res, 200, await examsService.saveMarks(req, req.params.id, req.body));
}));

academicsRouter.post("/exams/assessments/:id/lock", requirePermissionKey("examination.create", "examination.update"), route(async (req, res) => {
  send(res, 200, await examsService.setLocked(req, req.params.id, true));
}));

academicsRouter.post("/exams/assessments/:id/unlock", requirePermissionKey("examination.approve"), route(async (req, res) => {
  send(res, 200, await examsService.setLocked(req, req.params.id, false));
}));

academicsRouter.get("/exams/classes/:id/results", requirePermissionKey("examination.read", "examination.create"), route(async (req, res) => {
  send(res, 200, await examsService.classResults(req, req.params.id));
}));

academicsRouter.post("/exams/classes/:id/publish", requirePermissionKey("examination.approve"), route(async (req, res) => {
  send(res, 200, await examsService.publish(req, req.params.id, true));
}));

academicsRouter.post("/exams/classes/:id/withdraw", requirePermissionKey("examination.approve"), route(async (req, res) => {
  send(res, 200, await examsService.publish(req, req.params.id, false));
}));

// Keeps unknown academic lists from falling through to older demo routes.
academicsRouter.all("/academics/:kind", route(async () => fail(404, "Unknown list.")));
