import { postgresService } from "../../database/postgres";
import { standingsOf } from "../academics/standing.service";

// What reports can be made of. A dataset is one kind of thing with its columns; a report is a choice
// of columns, filters and groups over one dataset. People see a dataset only if they may see the
// module it comes from.

export type ColumnType = "text" | "choice" | "number" | "money" | "percent" | "date";
export type Column = { key: string; label: string; type: ColumnType };
export type Dataset = { key: string; label: string; needs: string; module: string; sql: string; columns: Column[]; load?: (institutionId: string) => Promise<unknown[]> };
export type Filter = { key: string; op: string; value?: string };
export type Measure = { fn: "count" | "sum" | "avg" | "min" | "max"; key?: string };
export type Spec = { dataset: string; columns?: string[]; filters?: Filter[]; groupBy?: string[]; measures?: Measure[]; sort?: { key: string; desc?: boolean }; top?: number };

const c = (key: string, label: string, type: ColumnType = "text"): Column => ({ key, label, type });
const PLACE = "LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_sessions se ON se.id = s.session_id JOIN acad_programs p ON p.id = st.program_id JOIN acad_departments d ON d.id = p.department_id";
const PLACE_COLUMNS = [c("program", "Program", "choice"), c("department", "Department", "choice"), c("term", "Term", "number"), c("section", "Section", "choice"), c("session", "Session", "choice")];
const PLACE_SQL = "p.name AS program, d.name AS department, s.term_no AS term, s.name AS section, se.name AS session";

export const DATASETS: Dataset[] = [
  {
    key: "students", label: "Students", module: "student", needs: "student.read",
    sql: `SELECT st.student_no, st.full_name, ${PLACE_SQL}, st.roll_no, INITCAP(st.gender) AS gender, INITCAP(st.status) AS status, st.admission_date AS admitted_on, st.date_of_birth, st.phone, st.email, st.guardian_name, st.guardian_phone FROM acad_students st ${PLACE} WHERE st.institution_id = $1`,
    columns: [c("student_no", "Student ID"), c("full_name", "Name"), ...PLACE_COLUMNS, c("roll_no", "Roll"), c("gender", "Gender", "choice"), c("status", "Status", "choice"), c("admitted_on", "Admitted on", "date"), c("date_of_birth", "Date of birth", "date"), c("phone", "Phone"), c("email", "Email"), c("guardian_name", "Guardian"), c("guardian_phone", "Guardian's phone")],
  },
  {
    key: "standing", label: "Students' results and attendance", module: "student", needs: "student.read",
    load: async (institutionId) => {
      const { rows } = await postgresService.query(`SELECT st.id, st.student_no, st.full_name, ${PLACE_SQL} FROM acad_students st ${PLACE} WHERE st.institution_id = $1 AND st.status = 'ACTIVE'`, [institutionId]);
      const { of } = await standingsOf(institutionId, rows.map((row: any) => row.id));
      return rows.map(({ id, ...row }: any) => { const mine = of.get(id)!; return { ...row, cgpa: mine.cgpa, credits: mine.credits, failed: mine.failed, attendance: mine.attendancePercent, classes_counted: mine.counted }; });
    },
    sql: "SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(student_no text, full_name text, program text, department text, term int, section text, session text, cgpa numeric, credits numeric, failed int, attendance numeric, classes_counted int) WHERE $1::text IS NOT NULL",
    columns: [c("student_no", "Student ID"), c("full_name", "Name"), ...PLACE_COLUMNS, c("cgpa", "CGPA", "number"), c("credits", "Credits with a result", "number"), c("failed", "Failed courses", "number"), c("attendance", "Attendance", "percent"), c("classes_counted", "Classes counted", "number")],
  },
  {
    key: "results", label: "Course results, one line per student and course", module: "examination", needs: "examination.read",
    load: async (institutionId) => {
      const { rows } = await postgresService.query("SELECT st.id, st.student_no, st.full_name, p.name AS program, d.name AS department FROM acad_students st JOIN acad_programs p ON p.id = st.program_id JOIN acad_departments d ON d.id = p.department_id WHERE st.institution_id = $1", [institutionId]);
      const { rows: classes } = await postgresService.query("SELECT k.id, COALESCE(t.full_name, 'None') AS teacher, s.term_no FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id WHERE k.institution_id = $1 AND k.results_published_at IS NOT NULL", [institutionId]);
      const taught = new Map<string, any>(classes.map((row: any) => [row.id, row])), { of } = await standingsOf(institutionId, rows.map((row: any) => row.id));
      return rows.flatMap(({ id, ...row }: any) => of.get(id)!.courses.map((course) => ({ ...row, course: `${course.code} ${course.title}`, teacher: taught.get(course.classId)?.teacher, session: course.session, term: taught.get(course.classId)?.term_no, percent: course.percent, grade_point: course.gradePoint, letter: course.letter, passed: course.passed ? 100 : 0 })));
    },
    sql: "SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(student_no text, full_name text, program text, department text, course text, teacher text, session text, term int, percent numeric, grade_point numeric, letter text, passed numeric) WHERE $1::text IS NOT NULL",
    columns: [c("student_no", "Student ID"), c("full_name", "Name"), c("course", "Course", "choice"), c("teacher", "Teacher", "choice"), c("program", "Program", "choice"), c("department", "Department", "choice"), c("term", "Term", "number"), c("session", "Session", "choice"), c("percent", "Mark", "percent"), c("grade_point", "Grade point", "number"), c("letter", "Grade", "choice"), c("passed", "Passed", "percent")],
  },
  {
    key: "teachers", label: "Teachers", module: "teacher", needs: "teacher.read",
    sql: `SELECT t.employee_no, t.full_name, COALESCE(d.name, 'None') AS department, t.designation, t.qualification, INITCAP(REPLACE(t.status, '_', ' ')) AS status, t.joined_on, t.phone, t.email, COALESCE(k.classes, 0) AS classes, COALESCE(k.students, 0) AS students, COALESCE(k.credits, 0) AS credits
      FROM acad_teachers t LEFT JOIN acad_departments d ON d.id = t.department_id LEFT JOIN LATERAL (SELECT COUNT(*)::int AS classes, SUM(co.credits) AS credits, SUM((SELECT COUNT(*) FROM acad_students x WHERE x.section_id = a.section_id AND x.status = 'ACTIVE'))::int AS students
        FROM acad_classes a JOIN acad_courses co ON co.id = a.course_id JOIN acad_sections s ON s.id = a.section_id JOIN acad_sessions se ON se.id = s.session_id WHERE a.teacher_id = t.id AND se.is_current) k ON TRUE WHERE t.institution_id = $1`,
    columns: [c("employee_no", "Employee number"), c("full_name", "Name"), c("department", "Department", "choice"), c("designation", "Post", "choice"), c("qualification", "Qualification"), c("status", "Status", "choice"), c("joined_on", "Joined on", "date"), c("classes", "Classes now", "number"), c("credits", "Credits taught now", "number"), c("students", "Students taught now", "number"), c("phone", "Phone"), c("email", "Email")],
  },
  {
    key: "departments", label: "Departments", module: "institution", needs: "student.read",
    sql: `SELECT d.code, d.name, COALESCE(f.name, 'None') AS faculty, COALESCE(x.name, 'None') AS campus, (SELECT COUNT(*)::int FROM acad_programs p WHERE p.department_id = d.id) AS programs, (SELECT COUNT(*)::int FROM acad_courses x WHERE x.department_id = d.id) AS courses, (SELECT COUNT(*)::int FROM acad_teachers t WHERE t.department_id = d.id AND t.status <> 'INACTIVE') AS teachers,
        (SELECT COUNT(*)::int FROM acad_students st JOIN acad_programs p ON p.id = st.program_id WHERE p.department_id = d.id AND st.status = 'ACTIVE') AS students,
        (SELECT ROUND(COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE')) * 100.0 / NULLIF(COUNT(*) FILTER (WHERE m.status <> 'EXCUSED'), 0), 1) FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses x ON x.id = k.course_id WHERE x.department_id = d.id) AS attendance
      FROM acad_departments d LEFT JOIN inst_faculties f ON f.id = d.faculty_id LEFT JOIN inst_campuses x ON x.id = d.campus_id WHERE d.institution_id = $1`,
    columns: [c("code", "Code"), c("name", "Department", "choice"), c("faculty", "Faculty", "choice"), c("campus", "Campus", "choice"), c("programs", "Programs", "number"), c("courses", "Courses", "number"), c("teachers", "Teachers", "number"), c("students", "Students", "number"), c("attendance", "Attendance in its courses", "percent")],
  },
  {
    key: "attendance", label: "Attendance, one line per class and student", module: "attendance", needs: "attendance.read",
    sql: `SELECT a.held_on, st.student_no, st.full_name, co.title AS course, COALESCE(t.full_name, 'None') AS teacher, ${PLACE_SQL.replace("s.term_no", "ks.term_no").replace("s.name AS section", "ks.name AS section").replace("se.name", "kse.name")}, INITCAP(m.status) AS mark, CASE WHEN m.status IN ('PRESENT', 'LATE') THEN 100 WHEN m.status = 'ABSENT' THEN 0 END AS present
      FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses co ON co.id = k.course_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id JOIN acad_sections ks ON ks.id = k.section_id JOIN acad_sessions kse ON kse.id = ks.session_id
        JOIN acad_students st ON st.id = m.student_id JOIN acad_programs p ON p.id = st.program_id JOIN acad_departments d ON d.id = p.department_id WHERE k.institution_id = $1`,
    columns: [c("held_on", "Date", "date"), c("student_no", "Student ID"), c("full_name", "Name"), c("course", "Course", "choice"), c("teacher", "Teacher", "choice"), ...PLACE_COLUMNS, c("mark", "Mark", "choice"), c("present", "Attendance", "percent")],
  },
  {
    key: "invoices", label: "Fee invoices: billed, paid and still owed", module: "finance", needs: "finance.read",
    sql: `SELECT i.invoice_number, i.student_no, i.student_name, i.program_name AS program, i.title, i.issued_on, i.due_date, CASE WHEN i.status <> 'ISSUED' THEN INITCAP(i.status) WHEN i.outstanding_amount <= 0 THEN 'Paid' WHEN i.due_date < CURRENT_DATE THEN 'Overdue' WHEN i.paid_amount > 0 THEN 'Part paid' ELSE 'Not paid' END AS state,
        i.amount_due AS amount, i.paid_amount AS paid, CASE WHEN i.status = 'ISSUED' THEN GREATEST(i.outstanding_amount, 0) ELSE 0 END AS unpaid FROM fin_invoice_balances i WHERE i.institution_id = $1`,
    columns: [c("invoice_number", "Invoice"), c("student_no", "Student ID"), c("student_name", "Name"), c("program", "Program", "choice"), c("title", "For"), c("issued_on", "Issued on", "date"), c("due_date", "Due on", "date"), c("state", "State", "choice"), c("amount", "Amount", "money"), c("paid", "Paid", "money"), c("unpaid", "Not paid", "money")],
  },
  {
    key: "payments", label: "Fee payments: money received", module: "finance", needs: "finance.read",
    sql: `SELECT x.receipt_number, x.paid_on, i.student_no, i.student_name, i.program_name AS program, i.title, INITCAP(REPLACE(x.method, '_', ' ')) AS method, x.reference, INITCAP(x.status) AS status, x.amount FROM fin_payments x JOIN fin_invoice_balances i ON i.id = x.invoice_id WHERE x.institution_id = $1`,
    columns: [c("receipt_number", "Receipt"), c("paid_on", "Paid on", "date"), c("student_no", "Student ID"), c("student_name", "Name"), c("program", "Program", "choice"), c("title", "For"), c("method", "Method", "choice"), c("reference", "Reference"), c("status", "Status", "choice"), c("amount", "Amount", "money")],
  },
  {
    key: "employees", label: "Teachers and staff with their pay", module: "hr", needs: "hr.read",
    sql: `SELECT e.*, s.basic, s.basic + s.house_rent + s.medical + s.transport + s.other_allowance AS gross, s.basic + s.house_rent + s.medical + s.transport + s.other_allowance - s.tax - s.provident_fund - s.other_deduction AS net
      FROM (SELECT 'Teacher' AS kind, t.id, t.employee_no, t.full_name, COALESCE(d.name, 'None') AS department, t.designation, t.joined_on, INITCAP(REPLACE(t.status, '_', ' ')) AS status FROM acad_teachers t LEFT JOIN acad_departments d ON d.id = t.department_id WHERE t.institution_id = $1
        UNION ALL SELECT 'Staff', h.id, h.employee_no, h.full_name, h.department, h.designation, h.joined_on, INITCAP(REPLACE(h.status, '_', ' ')) FROM hr_staff h WHERE h.institution_id = $1) e
      LEFT JOIN hr_salaries s ON s.institution_id = $1 AND s.person_type = UPPER(e.kind) AND s.person_id = e.id`,
    columns: [c("employee_no", "Employee number"), c("full_name", "Name"), c("kind", "Kind", "choice"), c("department", "Department", "choice"), c("designation", "Post", "choice"), c("joined_on", "Joined on", "date"), c("status", "Status", "choice"), c("basic", "Basic pay", "money"), c("gross", "Gross pay", "money"), c("net", "Net pay", "money")],
  },
  {
    key: "payslips", label: "Payslips", module: "hr", needs: "hr.read",
    sql: `SELECT r.month, x.employee_no, x.full_name, INITCAP(x.person_type) AS kind, x.designation, INITCAP(r.status) AS status, x.basic, x.allowances, x.deductions + x.leave_deduction + x.absence_deduction AS deductions, x.net_pay FROM hr_payslips x JOIN hr_payroll_runs r ON r.id = x.run_id WHERE r.institution_id = $1`,
    columns: [c("month", "Month", "date"), c("employee_no", "Employee number"), c("full_name", "Name"), c("kind", "Kind", "choice"), c("designation", "Post", "choice"), c("status", "Payroll", "choice"), c("basic", "Basic pay", "money"), c("allowances", "Allowances", "money"), c("deductions", "Deductions", "money"), c("net_pay", "Net pay", "money")],
  },
  {
    key: "loans", label: "Library loans", module: "library", needs: "library.read",
    sql: `SELECT l.issued_on, l.due_on, l.returned_on, b.title AS book, INITCAP(l.borrower_type) AS borrower_kind, l.borrower_no, l.borrower_name, CASE WHEN l.returned_on IS NOT NULL THEN 'Returned' WHEN l.due_on < CURRENT_DATE THEN 'Late' ELSE 'Out' END AS state, l.fine_amount AS fine FROM lib_loans l JOIN lib_books b ON b.id = l.book_id WHERE l.institution_id = $1`,
    columns: [c("issued_on", "Issued on", "date"), c("due_on", "Due on", "date"), c("returned_on", "Returned on", "date"), c("book", "Book"), c("borrower_kind", "Borrower", "choice"), c("borrower_no", "Number"), c("borrower_name", "Name"), c("state", "State", "choice"), c("fine", "Fine", "money")],
  },
];

// Ready reports. `ask` are the filters the page shows first.
export type Preset = { key: string; group: string; title: string; about: string; spec: Spec; ask: string[] };
const count: Measure[] = [{ fn: "count" }];
const active: Filter = { key: "status", op: "eq", value: "Active" };
export const PRESETS: Preset[] = [
  { key: "student-list", group: "student", title: "Student list", about: "Every student with program, section and phone.", ask: ["program", "section", "session", "status"], spec: { dataset: "students", columns: ["student_no", "full_name", "program", "term", "section", "roll_no", "gender", "status", "phone"], filters: [active], sort: { key: "student_no" } } },
  { key: "student-count", group: "student", title: "Students by program and gender", about: "How many students each program has.", ask: ["department", "session"], spec: { dataset: "students", groupBy: ["program", "gender"], measures: count, filters: [active] } },
  { key: "student-result", group: "student", title: "Results and attendance", about: "CGPA from published results, failed courses and attendance.", ask: ["program", "section", "session"], spec: { dataset: "standing", columns: ["student_no", "full_name", "program", "section", "cgpa", "credits", "failed", "attendance"], sort: { key: "cgpa", desc: true } } },
  { key: "student-result-program", group: "student", title: "Average result by program", about: "The average CGPA and attendance of each program.", ask: ["department", "session"], spec: { dataset: "standing", groupBy: ["program"], measures: [{ fn: "count" }, { fn: "avg", key: "cgpa" }, { fn: "avg", key: "attendance" }] } },
  { key: "teacher-load", group: "teacher", title: "Teachers and their classes", about: "Classes, credits and students of each teacher in the current session.", ask: ["department", "status"], spec: { dataset: "teachers", columns: ["employee_no", "full_name", "department", "designation", "classes", "credits", "students"], filters: [active], sort: { key: "credits", desc: true } } },
  { key: "teacher-department", group: "teacher", title: "Teachers by department and post", about: "How many teachers each department has in each post.", ask: ["status"], spec: { dataset: "teachers", groupBy: ["department", "designation"], measures: [{ fn: "count" }, { fn: "sum", key: "classes" }], filters: [active] } },
  { key: "teacher-attendance", group: "teacher", title: "Attendance in each teacher's classes", about: "How well students come to the classes of each teacher.", ask: ["held_on", "department"], spec: { dataset: "attendance", groupBy: ["teacher", "course"], measures: [{ fn: "count" }, { fn: "avg", key: "present" }] } },
  { key: "department-overview", group: "department", title: "Departments at a glance", about: "Programs, courses, teachers, students and attendance.", ask: [], spec: { dataset: "departments", columns: ["code", "name", "programs", "courses", "teachers", "students", "attendance"], sort: { key: "name" } } },
  { key: "department-result", group: "department", title: "Results by department", about: "Average CGPA, failed courses and attendance.", ask: ["session"], spec: { dataset: "standing", groupBy: ["department"], measures: [{ fn: "count" }, { fn: "avg", key: "cgpa" }, { fn: "sum", key: "failed" }, { fn: "avg", key: "attendance" }] } },
  { key: "finance-month", group: "finance", title: "Money received, month by month", about: "Confirmed payments by month and method.", ask: ["paid_on", "method", "program"], spec: { dataset: "payments", groupBy: ["paid_on:month", "method"], measures: [{ fn: "count" }, { fn: "sum", key: "amount" }], filters: [{ key: "status", op: "eq", value: "Confirmed" }] } },
  { key: "finance-unpaid", group: "finance", title: "Students who owe fees", about: "Every invoice with something left to pay.", ask: ["program", "due_date", "state"], spec: { dataset: "invoices", columns: ["invoice_number", "student_no", "student_name", "program", "title", "due_date", "state", "amount", "paid", "unpaid"], filters: [{ key: "unpaid", op: "gte", value: "0.01" }], sort: { key: "due_date" } } },
  { key: "finance-program", group: "finance", title: "Fees by program", about: "Billed, paid and unpaid for each program.", ask: ["issued_on"], spec: { dataset: "invoices", groupBy: ["program"], measures: [{ fn: "count" }, { fn: "sum", key: "amount" }, { fn: "sum", key: "paid" }, { fn: "sum", key: "unpaid" }], filters: [{ key: "state", op: "ne", value: "Cancelled" }] } },
  { key: "finance-pay", group: "finance", title: "Payroll by month", about: "What was paid to teachers and staff.", ask: ["month", "kind"], spec: { dataset: "payslips", groupBy: ["month:month", "kind"], measures: [{ fn: "count" }, { fn: "sum", key: "net_pay" }] } },
  { key: "attendance-section", group: "attendance", title: "Attendance by section", about: "The share of classes students came to.", ask: ["held_on", "program", "session"], spec: { dataset: "attendance", groupBy: ["program", "term", "section"], measures: [{ fn: "count" }, { fn: "avg", key: "present" }] } },
  { key: "attendance-month", group: "attendance", title: "Attendance by month", about: "How attendance moved over the months.", ask: ["held_on", "program", "course"], spec: { dataset: "attendance", groupBy: ["held_on:month"], measures: [{ fn: "count" }, { fn: "avg", key: "present" }] } },
  { key: "attendance-student", group: "attendance", title: "Attendance of each student", about: "Lowest attendance first.", ask: ["held_on", "program", "section", "course"], spec: { dataset: "attendance", groupBy: ["student_no", "full_name", "section"], measures: [{ fn: "count" }, { fn: "avg", key: "present" }], sort: { key: "avg_present" } } },
  { key: "admission-month", group: "admission", title: "Admissions by month and program", about: "How many students came in.", ask: ["admitted_on", "program"], spec: { dataset: "students", groupBy: ["admitted_on:month", "program"], measures: count } },
  { key: "admission-list", group: "admission", title: "Admitted students", about: "Who was admitted, newest first.", ask: ["admitted_on", "program", "gender"], spec: { dataset: "students", columns: ["admitted_on", "student_no", "full_name", "program", "gender", "guardian_name", "guardian_phone", "status"], sort: { key: "admitted_on", desc: true } } },
  { key: "admission-year", group: "admission", title: "Admissions by year", about: "Each year, with who is still here.", ask: ["program"], spec: { dataset: "students", groupBy: ["admitted_on:year", "status"], measures: count } },
];
