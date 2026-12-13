import { Request, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { one } from "../academics/academics.common";
import { examsService } from "../academics/teaching.service";
import { HostelError, route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { portalUser, subjectOf } from "../portal/portal.controller";
import { resitsService } from "./resits.service";
import { roomsService, seatingService } from "./seating.service";
import { tabulationService } from "./tabulation.service";
import { hm, timetableService } from "./timetable.service";

export const examinationRouter = Router();
const read = requirePermissionKey("examination.read");
const manage = requirePermissionKey("examination.approve");
const inst = (req: Request) => req.institutionId as string;
const word = (value: unknown) => (typeof value === "string" ? value : "");

examinationRouter.get("/examination/rooms", read, route(async (req, res) => send(res, 200, await roomsService.list(inst(req)))));
examinationRouter.post("/examination/rooms", manage, route(async (req, res) => send(res, 201, await roomsService.save(actorOf(req), null, req.body))));
examinationRouter.put("/examination/rooms/:id", manage, route(async (req, res) => send(res, 200, await roomsService.save(actorOf(req), req.params.id, req.body))));
examinationRouter.delete("/examination/rooms/:id", manage, route(async (req, res) => send(res, 200, await roomsService.remove(actorOf(req), req.params.id))));

examinationRouter.get("/examination/exams/:id/timetable", read, route(async (req, res) => send(res, 200, await timetableService.view(inst(req), req.params.id))));
examinationRouter.put("/examination/exams/:id/timetable", manage, route(async (req, res) => send(res, 200, await timetableService.save(actorOf(req), req.params.id, req.body))));
examinationRouter.post("/examination/exams/:id/timetable/publish", manage, route(async (req, res) => send(res, 200, await timetableService.publish(actorOf(req), req.params.id, req.body?.published !== false))));

examinationRouter.get("/examination/exams/:id/sittings", read, route(async (req, res) => send(res, 200, await seatingService.sittings(inst(req), req.params.id))));
examinationRouter.get("/examination/exams/:id/seats", read, route(async (req, res) => send(res, 200, await seatingService.plan(inst(req), req.params.id, req.query))));
examinationRouter.post("/examination/exams/:id/seats", manage, route(async (req, res) => send(res, 200, await seatingService.make(actorOf(req), req.params.id, req.body))));
examinationRouter.put("/examination/exams/:id/invigilators", manage, route(async (req, res) => send(res, 200, await seatingService.setInvigilators(actorOf(req), req.params.id, req.body))));
examinationRouter.post("/examination/exams/:id/seats/publish", manage, route(async (req, res) => send(res, 200, await seatingService.publish(actorOf(req), req.params.id, req.body?.published !== false))));

examinationRouter.get("/examination/tabulation", read, route(async (req, res) => send(res, 200, await tabulationService.sections(req))));
examinationRouter.get("/examination/tabulation/:id", read, route(async (req, res) => send(res, 200, await tabulationService.section(req, req.params.id))));

examinationRouter.get("/examination/resits/rules", read, route(async (req, res) => send(res, 200, await resitsService.rules(inst(req)))));
examinationRouter.put("/examination/resits/rules", manage, route(async (req, res) => send(res, 200, await resitsService.saveRules(actorOf(req), req.body))));
examinationRouter.get("/examination/resits", manage, route(async (req, res) => send(res, 200, await resitsService.list(inst(req), { status: word(req.query.status), kind: word(req.query.kind) }))));
examinationRouter.post("/examination/resits", manage, route(async (req, res) => send(res, 201, await resitsService.ask(actorOf(req), String(req.body?.studentId || ""), req.body, false))));
examinationRouter.post("/examination/resits/:id/decide", manage, route(async (req, res) => send(res, 200, await resitsService.decide(actorOf(req), req.params.id, req.body))));
examinationRouter.post("/examination/resits/:id/result", manage, route(async (req, res) => send(res, 200, await resitsService.result(actorOf(req), req.params.id, req.body))));

// Finding a student, and their transcript of published results.
examinationRouter.get("/examination/students", manage, route(async (req, res) => {
  const search = word(req.query.search).trim().slice(0, 100).replace(/[%_\\]/g, "\\$&");
  const { rows } = await postgresService.query(
    `SELECT st.id, st.student_no, st.full_name, p.name AS program FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
     WHERE st.institution_id = $1 AND (st.student_no ILIKE $2 || '%' OR st.full_name ILIKE '%' || $2 || '%') ORDER BY st.student_no LIMIT 20`, [inst(req), search]);
  send(res, 200, rows.map((row: any) => ({ id: row.id, studentNo: row.student_no, fullName: row.full_name, program: row.program })));
}));

examinationRouter.get("/examination/students/:id/transcript", manage, route(async (req, res) => {
  const student = await one(
    `SELECT st.*, p.name AS program, d.name AS department, t.name AS institution FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
     LEFT JOIN acad_departments d ON d.id = p.department_id JOIN erp_tenants t ON t.id = st.institution_id WHERE st.institution_id = $1 AND st.id = $2`, [inst(req), req.params.id], "Student not found.");
  const [transcript, choices] = await Promise.all([examsService.transcript(inst(req), student.id), resitsService.choices(inst(req), student.id)]);
  send(res, 200, {
    student: { id: student.id, studentNo: student.student_no, fullName: student.full_name, dateOfBirth: student.date_of_birth, status: student.status, program: student.program, department: student.department, institution: student.institution },
    transcript, choices,
  });
}));

// ---- For the student, or a guardian's child ------------------------------------------

const studentOf = async (req: Request): Promise<any> =>
  (await postgresService.query("SELECT id, section_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [inst(req), await subjectOf(req)])).rows[0];

const portalExams = async (req: Request) => {
  const student = await studentOf(req);
  if (!student) return { exams: [], resits: [], choices: [], isOpen: false };
  const { rows } = await postgresService.query(
    `SELECT e.id, e.name, c.code, c.title, a.exam_date, a.starts_at, a.ends_at, x.row_no, x.column_no, r.name AS room, r.building
     FROM acad_assessments a JOIN acad_exams e ON e.id = a.exam_id JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id
     LEFT JOIN exam_seats x ON x.assessment_id = a.id AND x.student_id = $2 AND e.seats_published_at IS NOT NULL LEFT JOIN exam_rooms r ON r.id = x.room_id
     WHERE e.institution_id = $1 AND k.section_id = $3 AND e.schedule_published_at IS NOT NULL AND a.exam_date >= CURRENT_DATE - 60 ORDER BY a.exam_date, a.starts_at`, [inst(req), student.id, student.section_id || ""]);
  const exams = new Map<string, any>();
  for (const row of rows) {
    if (!exams.has(row.id)) exams.set(row.id, { id: row.id, name: row.name, papers: [] });
    exams.get(row.id).papers.push({
      courseCode: row.code, courseTitle: row.title, date: row.exam_date, startsAt: hm(row.starts_at), endsAt: hm(row.ends_at),
      seat: row.room ? { room: row.room, building: row.building, row: row.row_no, column: row.column_no } : null,
    });
  }
  const [rules, resits, choices] = await Promise.all([resitsService.rules(inst(req)), resitsService.list(inst(req), { studentId: student.id }), resitsService.choices(inst(req), student.id)]);
  return { exams: [...exams.values()], isOpen: rules.isOpen, resits: resits.map(({ requestedBy, decidedBy, ...item }: any) => item), choices: choices.filter((item: any) => item.allowed) };
};

const studentOnly = async (req: Request): Promise<any> => {
  if (req.user?.role !== "STUDENT") throw new HostelError(403, "Only the student can ask for this.");
  const student = await studentOf(req);
  if (!student) throw new HostelError(404, "You have no student record here.");
  return student;
};

examinationRouter.get("/portal/exams", portalUser, route(async (req, res) => send(res, 200, await portalExams(req))));
examinationRouter.post("/portal/exams/resits", portalUser, route(async (req, res) => {
  await resitsService.ask(actorOf(req), (await studentOnly(req)).id, req.body, true);
  send(res, 201, await portalExams(req));
}));
examinationRouter.post("/portal/exams/resits/:id/cancel", portalUser, route(async (req, res) => {
  await resitsService.cancel(actorOf(req), (await studentOnly(req)).id, req.params.id);
  send(res, 200, await portalExams(req));
}));
