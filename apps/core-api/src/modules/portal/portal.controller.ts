import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { HostelContext, HostelError, contextOf, route, send, toIso } from "../hostel/hostel.common";
import { hostelBillingService } from "../hostel/hostel-billing.service";
import { hostelMealsService } from "../hostel/hostel-meals.service";
import { issuePaymentLink } from "../hostel/hostel-payment-links";
import { getRentSettings } from "../hostel/hostel-rent.repository";
import { requirePermission } from "../hostel/hostel.permissions";
import { usersService } from "../identity/identity.service";
import { actorOf } from "../identity/identity.controller";
import { attendanceService, examsService } from "../academics/teaching.service";
import { financeReports } from "../finance/finance.service";
import { noticesService } from "../notice/notice.service";
import { loansService } from "../library/library.service";
import { studentLeaveService } from "./student-leave.service";
import { offeredKind } from "./student-requests.service";
import { studentRequestsService } from "./student-requests.service";
import { workflowsService } from "../workflow/definitions.service";
import { applicationsService } from "../applications/applications.service";
import { lifelongService } from "../academics/lifelong.service";
import { Owner, portfolioService } from "../academics/portfolio.service";
import { childService } from "./child.service";
import { chatService } from "../chat/chat.service";
import { feePaymentsService } from "../finance/finance-online.service";
import { complaintsService, Raiser } from "../complaints/complaints.service";
import { guardiansService } from "../guardians/guardians.service";

// The student and guardian portal. A student sees their own record; a guardian sees only
// the students linked to them. Other students' ids from the browser are never trusted.
export const portalRouter = Router();

export const isStudent = (req: Request) => req.user?.role === "STUDENT" && req.user.linkedType === "STUDENT" && Boolean(req.user.linkedId);
export const isGuardian = (req: Request) => req.user?.role === "GUARDIAN";

export const portalUser = (req: Request, res: Response, next: NextFunction) => {
  if (isStudent(req) || isGuardian(req)) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "The portal is for student and guardian accounts." });
};

export const studentOnly = (req: Request, res: Response, next: NextFunction) => {
  if (isStudent(req)) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Only the student can do this." });
};

const hostelEnabled = (req: Request) => req.user!.modules.includes("hostel");

type Ward = { studentId: string; name: string; relationship: string };

const wardsOf = async (req: Request): Promise<Ward[]> =>
  (await postgresService.query(
    `SELECT l.student_id, l.relationship,
       (SELECT full_name FROM acad_students s WHERE s.institution_id = l.institution_id AND LOWER(s.student_no) = LOWER(l.student_id)) AS academic_name,
       (SELECT student_name FROM hostel_allocations a WHERE a.institution_id = l.institution_id AND LOWER(a.student_id) = LOWER(l.student_id)
        ORDER BY a.created_at DESC LIMIT 1) AS hostel_name,
       (SELECT full_name FROM erp_users s WHERE s.institution_id = l.institution_id AND s.linked_type = 'STUDENT' AND s.linked_id = l.student_id LIMIT 1) AS account_name
     FROM erp_guardian_links l WHERE l.guardian_user_id = $1 AND l.institution_id = $2 ORDER BY l.created_at`,
    [req.user!.userId, req.institutionId]
  )).rows.map((row: any) => ({ studentId: row.student_id, name: row.academic_name || row.hostel_name || row.account_name || row.student_id, relationship: row.relationship }));

// Whose records this request is about. A guardian picks a ward with ?student=, checked against their links.
export const subjectOf = async (req: Request): Promise<string> => {
  if (isStudent(req)) return req.user!.linkedId as string;
  const wards = await wardsOf(req);
  if (wards.length === 0) throw new HostelError(404, "No students are linked to this guardian account yet. Ask the institution to link them.");
  const wanted = typeof req.query.student === "string" ? req.query.student : wards[0].studentId;
  const ward = wards.find((item) => item.studentId.toLowerCase() === wanted.toLowerCase());
  if (!ward) throw new HostelError(404, "This student is not linked to your account.");
  return ward.studentId;
};

// The student's current stay, or their latest one if they have left.
const myAllocation = async (req: Request) => {
  const { rows } = await postgresService.query(
    `SELECT * FROM hostel_allocations WHERE institution_id = $1 AND LOWER(student_id) = LOWER($2)
     ORDER BY (status = 'Allocated') DESC, created_at DESC LIMIT 1`,
    [req.institutionId, await subjectOf(req)]
  );
  return rows[0] || null;
};

const studentCtx = (req: Request): HostelContext => ({ ...contextOf(req), actorEmail: req.user!.email || req.user!.username || "student" });

portalRouter.get("/portal/me", portalUser, route(async (req, res) => {
  const wards = isGuardian(req) ? await wardsOf(req) : [];
  const studentId = isGuardian(req) && wards.length === 0 ? null : await subjectOf(req);
  const allocation = hostelEnabled(req) && studentId ? await myAllocation(req) : null;
  // A student of the institution (an academic record), not only a hostel resident.
  const enrolled = studentId
    ? Boolean((await postgresService.query("SELECT 1 FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [req.institutionId, studentId])).rows[0])
    : false;
  send(res, 200, {
    enrolled,
    tenantKind: req.user!.tenantKind || "EDUCATION",
    fullName: req.user!.fullName,
    username: req.user!.username,
    role: req.user!.role,
    isGuardian: isGuardian(req),
    wards,
    studentId,
    studentName: isGuardian(req) ? wards.find((item) => item.studentId === studentId)?.name || null : req.user!.fullName,
    modules: req.user!.modules,
    hostel: allocation && {
      allocationId: allocation.id,
      status: allocation.status,
      room: allocation.room_label,
      seatNumber: allocation.seat_number,
      monthlyRent: Number(allocation.monthly_rent),
      startDate: allocation.start_date,
      endDate: allocation.end_date,
    },
  });
}));

// Attendance and published results, for the student or a guardian's ward.
portalRouter.get("/portal/academics", portalUser, route(async (req, res) => {
  const studentNo = await subjectOf(req);
  const { rows } = await postgresService.query(
    `SELECT st.id, st.student_no, st.full_name, st.status, p.name AS program_name, p.term_label, s.term_no, s.name AS section_name, se.name AS session_name
     FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id
     LEFT JOIN acad_sessions se ON se.id = s.session_id WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`,
    [req.institutionId, studentNo]
  );
  const student = rows[0];
  if (!student) return send(res, 200, { enrolled: false });
  const [attendance, transcript] = await Promise.all([
    attendanceService.studentSummary(req.institutionId as string, student.id),
    examsService.transcript(req.institutionId as string, student.id),
  ]);
  send(res, 200, {
    enrolled: true,
    program: student.program_name,
    section: student.section_name ? `${student.term_label} ${student.term_no} (${student.section_name}), ${student.session_name}` : null,
    status: student.status,
    attendance,
    transcript,
  });
}));

// The child at a glance: subjects with teachers, results against the class, quizzes, assignments,
// attendance, skills, what to work on and what is going well. For the student or a guardian's ward.
// Messages between a guardian and the child's teachers. Guardians only; the child is checked by subjectOf.
const guardianOnly = (req: Request, res: Response, next: NextFunction) => {
  if (isGuardian(req)) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Messages to teachers are for guardian accounts." });
};
const guardianCaller = (req: Request) => ({ institutionId: req.institutionId as string, userId: req.user!.userId, fullName: req.user!.fullName });

portalRouter.get("/portal/chat/teachers", guardianOnly, route(async (req, res) => {
  send(res, 200, await chatService.guardianTeachers(guardianCaller(req), await subjectOf(req)));
}));

portalRouter.get("/portal/chat/teachers/:teacherId", guardianOnly, route(async (req, res) => {
  send(res, 200, await chatService.guardianThread(guardianCaller(req), await subjectOf(req), String(req.params.teacherId), req.query.before));
}));

portalRouter.post("/portal/chat/teachers/:teacherId/messages", guardianOnly, route(async (req, res) => {
  send(res, 201, await chatService.guardianSend(guardianCaller(req), await subjectOf(req), String(req.params.teacherId), req.body?.body));
}));

portalRouter.get("/portal/overview", portalUser, route(async (req, res) => {
  send(res, 200, await childService.overview(req.institutionId as string, await subjectOf(req)));
}));
// A month of attendance, day by day: class days, absences, leave, holidays and off days.
portalRouter.get("/portal/attendance/calendar", portalUser, route(async (req, res) => {
  send(res, 200, await childService.attendanceMonth(req.institutionId as string, await subjectOf(req), typeof req.query.month === "string" ? req.query.month : undefined));
}));
// The weekly class routine of the student's section.
portalRouter.get("/portal/routine", portalUser, route(async (req, res) => {
  send(res, 200, await childService.routine(req.institutionId as string, await subjectOf(req)));
}));

// The student's whole record at every institution, for the student or a guardian's ward.
portalRouter.get("/portal/record", portalUser, route(async (req, res) => {
  const { rows } = await postgresService.query(
    "SELECT identity_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)",
    [req.institutionId, await subjectOf(req)]
  );
  if (!rows[0]?.identity_id) return send(res, 200, { enrolled: false });
  send(res, 200, { enrolled: true, ...(await lifelongService.record(rows[0].identity_id, { institutionId: req.institutionId as string, owner: true, canHealth: false, canFinance: false, school: typeof req.query.school === "string" ? req.query.school : null })) });
}));

// Skills, achievements and the public profile, kept by the student (or a guardian for their ward).
const ownerOf = async (req: Request): Promise<Owner> => {
  const { rows } = await postgresService.query(
    "SELECT identity_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [req.institutionId, await subjectOf(req)]);
  if (!rows[0]?.identity_id) throw new HostelError(404, "No student record is linked to this account.");
  return { identityId: rows[0].identity_id, institutionId: req.institutionId as string, userId: req.user!.userId, email: req.user!.email || req.user!.username || "" };
};

portalRouter.get("/portal/portfolio", portalUser, route(async (req, res) => send(res, 200, await portfolioService.mine(await ownerOf(req)))));
portalRouter.post("/portal/portfolio/items", portalUser, route(async (req, res) => send(res, 201, await portfolioService.saveItem(await ownerOf(req), req.body))));
portalRouter.put("/portal/portfolio/items/:id", portalUser, route(async (req, res) => send(res, 200, await portfolioService.saveItem(await ownerOf(req), req.body, req.params.id))));
portalRouter.delete("/portal/portfolio/items/:id", portalUser, route(async (req, res) => send(res, 200, await portfolioService.removeItem(await ownerOf(req), req.params.id))));
portalRouter.post("/portal/portfolio/items/:id/evidence", portalUser, route(async (req, res) => send(res, 201, await portfolioService.addEvidence(await ownerOf(req), req.params.id, req.body))));
portalRouter.delete("/portal/portfolio/evidence/:id", portalUser, route(async (req, res) => send(res, 200, await portfolioService.removeEvidence(await ownerOf(req), req.params.id))));
portalRouter.get("/portal/portfolio/evidence/:id", portalUser, route(async (req, res) => send(res, 200, await portfolioService.evidenceFile((await ownerOf(req)).identityId, req.params.id))));
portalRouter.put("/portal/portfolio/profile", portalUser, route(async (req, res) => send(res, 200, await portfolioService.saveProfile(await ownerOf(req), req.body))));

// Tuition and other fees billed through finance, for the student or a guardian's ward.
portalRouter.get("/portal/fees", portalUser, route(async (req, res) => {
  if (!req.user!.modules.includes("finance")) return send(res, 200, { invoices: [], payments: [], totalOutstanding: 0, totalOverdue: 0, online: { bkash: false }, onlinePayments: [] });
  const studentNo = await subjectOf(req);
  const [statement, online, onlinePayments] = await Promise.all([
    financeReports.statement(req.institutionId as string, studentNo),
    feePaymentsService.availability(req.institutionId as string),
    feePaymentsService.ofStudent(req.institutionId as string, studentNo),
  ]);
  send(res, 200, { ...statement, online, onlinePayments });
}));

// Complaints the student or guardian raised about this student, followed to a resolution.
const complaintsOn = (req: Request, res: Response, next: NextFunction) => {
  if (req.user!.modules.includes("objection")) return next();
  res.status(404).json({ success: false, statusCode: 404, error: "Complaints are not handled here." });
};
const raiserOf = (req: Request): Raiser => ({
  institutionId: req.institutionId as string, userId: req.user!.userId, role: req.user!.role, name: req.user!.fullName || req.user!.username || "",
});

portalRouter.get("/portal/complaints", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 200, await complaintsService.mine(raiserOf(req), await subjectOf(req)));
}));
portalRouter.post("/portal/complaints", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 201, await complaintsService.raise(raiserOf(req), await subjectOf(req), req.body));
}));
portalRouter.get("/portal/complaints/options", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 200, await complaintsService.options(raiserOf(req), await subjectOf(req), req.query.kind));
}));
portalRouter.post("/portal/complaints/:id/appeal", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 201, await complaintsService.appeal(raiserOf(req), await subjectOf(req), String(req.params.id), req.body?.reason));
}));
portalRouter.get("/portal/complaints/:id", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 200, await complaintsService.mineOne(raiserOf(req), await subjectOf(req), String(req.params.id)));
}));
portalRouter.post("/portal/complaints/:id/replies", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 201, await complaintsService.raiserReply(raiserOf(req), await subjectOf(req), String(req.params.id), req.body?.body));
}));
portalRouter.post("/portal/complaints/:id/reopen", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 200, await complaintsService.reopen(raiserOf(req), await subjectOf(req), String(req.params.id), req.body?.reason));
}));
portalRouter.post("/portal/complaints/:id/close", portalUser, complaintsOn, route(async (req, res) => {
  send(res, 200, await complaintsService.raiserClose(raiserOf(req), await subjectOf(req), String(req.params.id), req.body));
}));

// Messages and meeting invitations from the school to this guardian (module "guardian").
const guardianModule = (req: Request, res: Response, next: NextFunction) => {
  if (isGuardian(req) && req.user!.modules.includes("guardian")) return next();
  res.status(404).json({ success: false, statusCode: 404, error: "Nothing from the school here." });
};
portalRouter.get("/portal/school", guardianModule, route(async (req, res) => {
  send(res, 200, await guardiansService.inbox(req.institutionId as string, req.user!.userId));
}));
portalRouter.post("/portal/school/messages/:id/read", guardianModule, route(async (req, res) => {
  send(res, 200, await guardiansService.readMessage(req.institutionId as string, req.user!.userId, String(req.params.id)));
}));
portalRouter.post("/portal/school/meetings/:id/answer", guardianModule, route(async (req, res) => {
  send(res, 200, await guardiansService.answer(req.institutionId as string, req.user!.userId, String(req.params.id), req.body));
}));

// A guardian (or the student) pays one invoice, or part of it, with bKash. The answer is the
// bKash checkout address to send the browser to.
portalRouter.post("/portal/fees/invoices/:id/pay", portalUser, route(async (req, res) => {
  if (!req.user!.modules.includes("finance")) throw new HostelError(404, "Fees are not used here.");
  const payer = { userId: req.user!.userId, role: req.user!.role, name: req.user!.fullName || req.user!.username || "" };
  send(res, 200, await feePaymentsService.start(req.institutionId as string, payer, await subjectOf(req), String(req.params.id), req.body?.amount));
}));

// Notices for this account's audience: students or guardians.
portalRouter.get("/portal/notices", portalUser, route(async (req, res) => {
  send(res, 200, await noticesService.feed(req.institutionId as string, req.user!.role));
}));

portalRouter.get("/portal/library", portalUser, route(async (req, res) => {
  if (!req.user!.modules.includes("library")) return send(res, 200, []);
  send(res, 200, await loansService.ofPerson(req.institutionId as string, "STUDENT", await subjectOf(req)));
}));

portalRouter.get("/portal/invoices", portalUser, route(async (req, res) => {
  const allocation = hostelEnabled(req) ? await myAllocation(req) : null;
  if (!allocation) return send(res, 200, { invoices: [], payments: [], totalOutstanding: 0, totalOverdue: 0 });
  const ledger = await hostelBillingService.getLedger(req.institutionId as string, allocation.id);
  send(res, 200, { invoices: ledger.invoices, payments: ledger.payments, totalOutstanding: ledger.totalOutstanding, totalOverdue: ledger.totalOverdue });
}));

// A fresh, single-use payment link for one of the student's own invoices.
portalRouter.post("/portal/invoices/:id/pay", portalUser, route(async (req, res) => {
  const allocation = await myAllocation(req);
  const { rows } = await postgresService.query(
    "SELECT outstanding_amount FROM hostel_invoice_balances WHERE institution_id = $1 AND id = $2 AND allocation_id = $3",
    [req.institutionId, req.params.id, allocation?.id || ""]
  );
  if (!rows[0]) throw new HostelError(404, "Invoice not found.");
  if (Number(rows[0].outstanding_amount) <= 0) throw new HostelError(409, "This invoice is already paid.");
  send(res, 200, { url: await issuePaymentLink(req.institutionId as string, req.params.id) });
}));

portalRouter.get("/portal/meals", portalUser, route(async (req, res) => {
  if (!hostelEnabled(req)) return send(res, 200, { meals: [], orders: [], canBook: false });
  const allocation = await myAllocation(req);
  const [meals, mine, settings] = await Promise.all([
    hostelMealsService.list(req.institutionId as string),
    allocation ? hostelMealsService.memberSummary(req.institutionId as string, allocation.id) : null,
    getRentSettings(req.institutionId as string),
  ]);
  // Drafts and cancelled meals are staff business.
  const visible = meals
    .filter((meal: any) => ["Published", "Booking Open", "Booking Closed"].includes(meal.status))
    .map(({ totalOrders, totalMeals, expectedRevenue, createdBy, publishedBy, ...meal }: any) => meal);
  send(res, 200, {
    meals: visible,
    orders: mine?.orders || [],
    summary: mine && { totalMealsOrdered: mine.totalMealsOrdered, totalCost: mine.totalCost, totalPaid: mine.totalPaid, totalOutstanding: mine.totalOutstanding },
    // Guardians can see orders, but only the student orders.
    canBook: isStudent(req) && allocation?.status === "Allocated",
    timezone: settings.timezone,
  });
}));

portalRouter.get("/portal/meals/:id/image", portalUser, route(async (req, res) => {
  const { meal } = await hostelMealsService.get(req.institutionId as string, req.params.id);
  if (!["Published", "Booking Open", "Booking Closed"].includes(meal.status)) throw new HostelError(404, "Meal not found.");
  send(res, 200, await hostelMealsService.image(req.institutionId as string, req.params.id));
}));

// The same booking rules as staff use: the deadline is checked by the database clock.
portalRouter.post("/portal/meals/:id/book", studentOnly, route(async (req, res) => {
  const allocation = await myAllocation(req);
  if (!allocation || allocation.status !== "Allocated") throw new HostelError(409, "Only a student with a hostel seat can book meals.");
  send(res, 201, await hostelMealsService.book(studentCtx(req), req.params.id, { allocationId: allocation.id, quantity: req.body?.quantity }));
}));

const ownBooking = async (req: Request) => {
  const allocation = await myAllocation(req);
  const { rows } = await postgresService.query(
    "SELECT id FROM hostel_meal_bookings WHERE institution_id = $1 AND id = $2 AND allocation_id = $3",
    [req.institutionId, req.params.id, allocation?.id || ""]
  );
  if (!rows[0]) throw new HostelError(404, "Order not found.");
};

portalRouter.put("/portal/meal-bookings/:id", studentOnly, route(async (req, res) => {
  await ownBooking(req);
  send(res, 200, await hostelMealsService.changeBooking(studentCtx(req), req.params.id, { quantity: req.body?.quantity }));
}));

portalRouter.post("/portal/meal-bookings/:id/cancel", studentOnly, route(async (req, res) => {
  await ownBooking(req);
  send(res, 200, await hostelMealsService.changeBooking(studentCtx(req), req.params.id, { cancel: true }));
}));

// ---- Staff: a portal account for a hostel student --------------------------

portalRouter.get("/hostel/allocations/:id/account", requirePermission("manage_allocations", "manage_students", "view_due_rent"), route(async (req, res) => {
  const { rows } = await postgresService.query("SELECT student_id FROM hostel_allocations WHERE institution_id = $1 AND id = $2", [req.institutionId, req.params.id]);
  if (!rows[0]) throw new HostelError(404, "Allocation not found.");
  const [user] = await usersService.lookup(req.institutionId as string, { linkedType: "STUDENT", linkedId: rows[0].student_id });
  send(res, 200, user ? { id: user.id, username: user.username, status: user.status, lastLoginAt: user.lastLoginAt, createdAt: user.createdAt } : null);
}));

portalRouter.post("/hostel/allocations/:id/account", requirePermission("manage_allocations", "manage_students"), route(async (req, res) => {
  const { rows } = await postgresService.query("SELECT * FROM hostel_allocations WHERE institution_id = $1 AND id = $2", [req.institutionId, req.params.id]);
  const allocation = rows[0];
  if (!allocation) throw new HostelError(404, "Allocation not found.");
  if (!allocation.student_email) throw new HostelError(400, "Add the student's email first. The sign-in details are sent there.");
  const result = await usersService.create(actorOf(req), {
    fullName: allocation.student_name,
    email: allocation.student_email,
    phone: allocation.student_phone || undefined,
    role: "STUDENT",
    linkedType: "STUDENT",
    linkedId: allocation.student_id,
  });
  send(res, 201, { user: { id: result.user.id, username: result.user.username, status: result.user.status, createdAt: toIso(result.user.createdAt) }, credentials: result.credentials });
}));

// ---- Leave: the student, or a linked guardian, applies; it goes through Application Management --

const subjectName = async (req: Request, studentNo: string) => {
  if (isStudent(req)) return req.user!.fullName || studentNo;
  return (await wardsOf(req)).find((item) => item.studentId.toLowerCase() === studentNo.toLowerCase())?.name || studentNo;
};

// Leave from classes is part of attendance: without that module there are no classes to miss.
const attendanceOn = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.modules.includes("attendance")) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "Your institution does not use attendance and leave." });
};

portalRouter.get("/portal/leaves", portalUser, attendanceOn, route(async (req, res) => {
  const studentNo = await subjectOf(req);
  send(res, 200, { types: studentLeaveService.types(), leaves: await studentLeaveService.ofStudent(req.institutionId as string, studentNo) });
}));
portalRouter.post("/portal/leaves", portalUser, attendanceOn, route(async (req, res) => {
  const studentNo = await subjectOf(req);
  const actor = { ...actorOf(req), fullName: req.user!.fullName || req.user!.username || "" };
  send(res, 201, await studentLeaveService.apply(actor, isStudent(req) ? "STUDENT" : "GUARDIAN", studentNo, await subjectName(req, studentNo), req.body));
}));
portalRouter.post("/portal/leaves/:id/cancel", portalUser, attendanceOn, route(async (req, res) => {
  send(res, 200, await studentLeaveService.cancel(actorOf(req), await subjectOf(req), req.params.id));
}));

// Transcript, certificate, ID card, hostel seat, scholarship and grievance requests.
portalRouter.get("/portal/requests", portalUser, route(async (req, res) => {
  const studentNo = await subjectOf(req);
  send(res, 200, { kinds: studentRequestsService.kinds(req.user!.modules), requests: await studentRequestsService.ofStudent(req.institutionId as string, studentNo),
    // Requests of the institution's own design, with what this person may send.
    workflows: await workflowsService.startable(req.institutionId as string, isStudent(req) ? "STUDENT" : "GUARDIAN"),
    workflowRequests: (await workflowsService.ofStudent(req.institutionId as string, studentNo)).map(({ appliedByUser, ...item }: any) => ({ ...item, mine: appliedByUser === req.user!.userId })),
  });
}));
portalRouter.post("/portal/workflows/:id", portalUser, route(async (req, res) => {
  const studentNo = await subjectOf(req);
  const actor = { ...actorOf(req), fullName: req.user!.fullName || req.user!.username || "" };
  send(res, 201, await workflowsService.start(actor, req.params.id, req.body, { role: isStudent(req) ? "STUDENT" : "GUARDIAN", studentNo, studentName: await subjectName(req, studentNo) }));
}));
portalRouter.post("/portal/workflow-requests/:id/cancel", portalUser, route(async (req, res) => {
  const id = await workflowsService.applicationOf(req.institutionId as string, await subjectOf(req), req.params.id);
  await applicationsService.cancel(actorOf(req), id);
  send(res, 200, { cancelled: true });
}));
portalRouter.post("/portal/requests", portalUser, route(async (req, res) => {
  if (!offeredKind(String(req.body?.kind || ""), req.user!.modules)) throw new HostelError(403, "Your institution does not offer this kind of request.");
  const studentNo = await subjectOf(req);
  const actor = { ...actorOf(req), fullName: req.user!.fullName || req.user!.username || "" };
  send(res, 201, await studentRequestsService.apply(actor, isStudent(req) ? "STUDENT" : "GUARDIAN", studentNo, await subjectName(req, studentNo), req.body));
}));
portalRouter.post("/portal/requests/:id/cancel", portalUser, route(async (req, res) => {
  send(res, 200, await studentRequestsService.cancel(actorOf(req), await subjectOf(req), req.params.id));
}));
