import { randomBytes } from "node:crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { amount, date, fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";
import { STUDENT_SELECT, insertInvoice } from "../finance/finance.service";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { qrSvg } from "../library/library-desk.service";
import { notificationService } from "../notifications/notifications.service";

// Passes: a student or teacher, a route and a stop, for a time. A bus never gets more passes than
// seats. A student's pass can be billed, and then the invoice is an ordinary one in Finance.

const SELECT = `SELECT p.*, r.name AS route_name, s.name AS stop_name, s.to_campus_at, s.from_campus_at, COALESCE(st.full_name, t.full_name) AS holder_name, COALESCE(st.student_no, t.employee_no) AS holder_no,
    i.invoice_number, i.outstanding_amount, i.status AS invoice_status
  FROM trn_passes p JOIN trn_routes r ON r.id = p.route_id JOIN trn_stops s ON s.id = p.stop_id LEFT JOIN acad_students st ON st.id = p.student_id LEFT JOIN acad_teachers t ON t.id = p.teacher_id
  LEFT JOIN fin_invoice_balances i ON i.id = p.invoice_id`;
const fromRow = (row: any) => ({
  id: row.id, code: row.code, holderKind: row.student_id ? "STUDENT" : "TEACHER", studentId: row.student_id, holderName: row.holder_name, holderNo: row.holder_no, routeId: row.route_id, routeName: row.route_name, stopId: row.stop_id, stopName: row.stop_name, toCampusAt: row.to_campus_at?.slice(0, 5) || null, fromCampusAt: row.from_campus_at?.slice(0, 5) || null,
  validFrom: row.valid_from, validTo: row.valid_to, status: row.status === "ACTIVE" && row.valid_to < todayBd() ? "ENDED" : row.status, fee: toMoney(row.fee), invoiceNumber: row.invoice_number || "", unpaid: row.invoice_status === "ISSUED" ? Math.max(0, toMoney(row.outstanding_amount)) : 0, note: row.note, reason: row.reason, createdAt: toIso(row.created_at),
});
const newCode = () => `BP-${randomBytes(5).toString("hex").toUpperCase()}`;

// The student's own account and their guardians' accounts.
export const familyOf = async (institutionId: string, studentId: string) =>
  (await postgresService.query(
    `SELECT u.id, s.student_no FROM acad_students s JOIN erp_users u ON u.institution_id = s.institution_id AND u.status = 'ACTIVE' AND u.linked_type = 'STUDENT' AND LOWER(u.linked_id) = LOWER(s.student_no) WHERE s.institution_id = $1 AND s.id = $2
     UNION SELECT l.guardian_user_id, s.student_no FROM acad_students s JOIN erp_guardian_links l ON l.institution_id = s.institution_id AND LOWER(l.student_id) = LOWER(s.student_no) WHERE s.institution_id = $1 AND s.id = $2`, [institutionId, studentId])).rows as { id: string; student_no: string }[];
export const tellFamily = async (institutionId: string, studentId: string, title: string, body: string, refKey: string) =>
  notificationService.send((await familyOf(institutionId, studentId)).map((user) => ({ institutionId, userId: user.id, kind: "TRANSPORT", title, body, studentNo: user.student_no, link: `/portal?student=${encodeURIComponent(user.student_no)}&tab=transport`, refKey })));

const placeFor = async (tx: PoolClient, institutionId: string, body: any, exceptPass = "") => {
  const { rows: [route] } = await tx.query("SELECT r.*, b.capacity, b.status AS bus_status FROM trn_routes r LEFT JOIN trn_buses b ON b.id = r.bus_id WHERE r.institution_id = $1 AND r.id = $2 FOR UPDATE OF r", [institutionId, body?.routeId]);
  if (!route || !route.is_active) fail(404, "This route is not running.");
  const { rows: [stop] } = await tx.query("SELECT * FROM trn_stops WHERE route_id = $1 AND id = $2", [route.id, body?.stopId]);
  if (!stop) fail(400, "Choose a stop of this route.");
  const validFrom = date(body?.validFrom, "Valid from") || todayBd(), validTo = date(body?.validTo, "Valid until", true) as string;
  if (validTo < validFrom) fail(400, "The last day cannot be before the first.");
  if (validTo < todayBd()) fail(400, "The last day is in the past.");
  const taken = async () => {
    const { rows: [row] } = await tx.query("SELECT COUNT(*)::int AS n FROM trn_passes WHERE route_id = $1 AND status = 'ACTIVE' AND valid_to >= $2 AND valid_from <= $3 AND id <> $4", [route.id, validFrom, validTo, exceptPass]);
    if (route.capacity && row.n >= route.capacity) fail(409, `All ${route.capacity} seats of ${route.name} are taken for these days.`);
  };
  return { route, stop, validFrom, validTo, taken };
};
const months = (from: string, to: string) => {
  const [a, b] = [from, to].map((item) => item.split("-").map(Number));
  return Math.max(1, (b[0] - a[0]) * 12 + b[1] - a[1] + (b[2] >= a[2] ? 1 : 0));
};
export const fareOf = (route: any, stop: any, from: string, to: string) => Math.round(toMoney(stop.fare ?? route.fare) * months(from, to) * 100) / 100;

const bill = async (tx: PoolClient, actor: Actor, studentId: string, passId: string, fee: number, label: string, from: string, to: string) => {
  const { rows: [student] } = await tx.query(`${STUDENT_SELECT} WHERE s.institution_id = $1 AND s.id = $2`, [actor.institutionId, studentId]);
  const { rows: [head] } = await tx.query("SELECT id, name FROM fin_fee_heads WHERE institution_id = $1 AND category = 'TRANSPORT' AND status = 'ACTIVE' ORDER BY created_at LIMIT 1", [actor.institutionId]);
  const due = new Date(Date.now() + 6 * 3_600_000 + 15 * 86_400_000).toISOString().slice(0, 10);
  const { id } = await insertInvoice(tx, actor, student, { title: `Bus pass, ${label}, ${from} to ${to}`.slice(0, 150), dueDate: due, issuedOn: todayBd(), items: [{ feeHeadId: head?.id || null, description: `Bus pass: ${label}`.slice(0, 150), amount: fee }] });
  await tx.query("UPDATE trn_passes SET invoice_id = $2 WHERE id = $1", [passId, id]);
};

export const passesService = {
  async list(institutionId: string, filters: { routeId?: string; status?: string; search?: string }) {
    const { rows } = await postgresService.query(
      `${SELECT} WHERE p.institution_id = $1 AND ($2 = '' OR p.route_id = $2) AND ($3 = '' OR ($3 = 'ENDED' AND p.status = 'ACTIVE' AND p.valid_to < $5::date) OR (p.status = $3 AND ($3 <> 'ACTIVE' OR p.valid_to >= $5::date)))
         AND ($4 = '' OR st.full_name ILIKE '%' || $4 || '%' OR t.full_name ILIKE '%' || $4 || '%' OR st.student_no ILIKE '%' || $4 || '%' OR t.employee_no ILIKE '%' || $4 || '%' OR p.code ILIKE $4 || '%')
       ORDER BY (p.status = 'ASKED') DESC, p.created_at DESC LIMIT 500`, [institutionId, filters.routeId || "", filters.status || "", (filters.search || "").replace(/[%_\\]/g, "\\$&"), todayBd()]);
    return rows.map(fromRow);
  },
  async get(institutionId: string, id: string) {
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE p.institution_id = $1 AND p.id = $2`, [institutionId, id]);
    if (!row) return fail(404, "Pass not found.");
    const pass = fromRow(row);
    const { rows: [tenant] } = await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [institutionId]);
    return { ...pass, institution: tenant?.name || "", qr: pass.status === "ACTIVE" ? await qrSvg(pass.code) : "" };
  },

  async people(institutionId: string, search: string) {
    const like = search.replace(/[%_\\]/g, "\\$&");
    const { rows } = await postgresService.query(
      `SELECT 'STUDENT' AS kind, id, full_name AS name, student_no AS no FROM acad_students WHERE institution_id = $1 AND status = 'ACTIVE' AND (full_name ILIKE '%' || $2 || '%' OR student_no ILIKE $2 || '%')
       UNION ALL SELECT 'TEACHER', id, full_name, employee_no FROM acad_teachers WHERE institution_id = $1 AND (full_name ILIKE '%' || $2 || '%' OR employee_no ILIKE $2 || '%') ORDER BY 3 LIMIT 20`, [institutionId, like]);
    return rows;
  },

  // The office gives a pass directly.
  async create(actor: Actor, body: any) {
    const kind = oneOf(body?.holderKind, "Pass for", ["STUDENT", "TEACHER"] as const, "STUDENT");
    const id = newId();
    const studentId = await inTx(async (tx) => {
      const { rows: [holder] } = await tx.query(`SELECT id, full_name FROM ${kind === "STUDENT" ? "acad_students" : "acad_teachers"} WHERE institution_id = $1 AND id = $2`, [actor.institutionId, body?.holderId]);
      if (!holder) fail(404, "Choose who the pass is for.");
      const place = await placeFor(tx, actor.institutionId, body);
      await place.taken();
      const { rows: [same] } = await tx.query(`SELECT 1 FROM trn_passes WHERE ${kind === "STUDENT" ? "student_id" : "teacher_id"} = $1 AND status = 'ACTIVE' AND valid_to >= $2 AND valid_from <= $3`, [holder.id, place.validFrom, place.validTo]);
      if (same) fail(409, `${holder.full_name} already has a pass for these days.`);
      const fee = kind === "TEACHER" || body?.fee === 0 || body?.fee === "0" ? 0 : body?.fee === undefined || body?.fee === "" ? fareOf(place.route, place.stop, place.validFrom, place.validTo) : amount(body.fee, "Fee", 0);
      await tx.query("INSERT INTO trn_passes (id, institution_id, code, student_id, teacher_id, route_id, stop_id, valid_from, valid_to, status, fee, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ACTIVE', $10, $11, $12)",
        [id, actor.institutionId, newCode(), kind === "STUDENT" ? holder.id : null, kind === "TEACHER" ? holder.id : null, place.route.id, place.stop.id, place.validFrom, place.validTo, fee, text(body?.note, "Note", 300), actor.email]);
      if (fee > 0) await bill(tx, actor, holder.id, id, fee, `${place.route.name}, ${place.stop.name}`, place.validFrom, place.validTo);
      await audit(tx, actor, "transport.pass", "trn_pass", id, `Gave a pass for ${place.route.name} to ${holder.full_name}${fee ? `, billed ${fee}` : ""}.`);
      return kind === "STUDENT" ? (holder.id as string) : null;
    });
    const pass = await this.get(actor.institutionId, id);
    if (studentId) await tellFamily(actor.institutionId, studentId, `Bus pass ready: ${pass.routeName}`, `From ${pass.stopName}, ${pass.validFrom} to ${pass.validTo}.${pass.fee ? ` Fee ${pass.fee} taka.` : ""}`, `bus-pass:${id}`);
    return pass;
  },

  // A student or guardian asks; the office decides.
  async ask(actor: Actor, studentNo: string, body: any) {
    const id = newId();
    await inTx(async (tx) => {
      const { rows: [student] } = await tx.query("SELECT id, full_name, status FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) FOR UPDATE", [actor.institutionId, studentNo]);
      if (!student || student.status !== "ACTIVE") fail(409, "Only an enrolled student can have a bus pass.");
      const place = await placeFor(tx, actor.institutionId, body);
      await place.taken();
      const { rows: [same] } = await tx.query("SELECT status FROM trn_passes WHERE student_id = $1 AND status IN ('ASKED', 'ACTIVE') AND valid_to >= $2 AND valid_from <= $3", [student.id, place.validFrom, place.validTo]);
      if (same) fail(409, same.status === "ASKED" ? "You have already asked for a pass. Wait for the answer, or take the request back." : "You already have a pass for these days.");
      await tx.query("INSERT INTO trn_passes (id, institution_id, code, student_id, route_id, stop_id, valid_from, valid_to, status, fee, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ASKED', $9, $10, $11)",
        [id, actor.institutionId, newCode(), student.id, place.route.id, place.stop.id, place.validFrom, place.validTo, fareOf(place.route, place.stop, place.validFrom, place.validTo), text(body?.note, "Note", 300), actor.email]);
      await audit(tx, actor, "transport.pass.ask", "trn_pass", id, `Asked for a pass on ${place.route.name} for ${studentNo}.`);
    });
    return this.get(actor.institutionId, id);
  },

  async decide(actor: Actor, id: string, body: any) {
    const decision = oneOf(body?.decision, "Decision", ["APPROVE", "REJECT"] as const);
    const reason = text(body?.reason, "Reason", 300, decision === "REJECT");
    const row = await inTx(async (tx) => {
      const { rows: [pass] } = await tx.query("SELECT * FROM trn_passes WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      if (!pass) fail(404, "Pass not found.");
      if (pass.status !== "ASKED") fail(409, "This request is already decided.");
      if (decision === "REJECT") await tx.query("UPDATE trn_passes SET status = 'REJECTED', reason = $2 WHERE id = $1", [id, reason]);
      else {
        const place = await placeFor(tx, actor.institutionId, { routeId: pass.route_id, stopId: pass.stop_id, validFrom: pass.valid_from, validTo: pass.valid_to }, id);
        await place.taken();
        const fee = body?.fee === undefined || body?.fee === "" ? toMoney(pass.fee) : amount(body.fee, "Fee", 0);
        await tx.query("UPDATE trn_passes SET status = 'ACTIVE', fee = $2, reason = '' WHERE id = $1", [id, fee]);
        if (fee > 0) await bill(tx, actor, pass.student_id, id, fee, `${place.route.name}, ${place.stop.name}`, pass.valid_from, pass.valid_to);
      }
      await audit(tx, actor, `transport.pass.${decision.toLowerCase()}`, "trn_pass", id, `${decision === "APPROVE" ? "Approved" : "Rejected"} a bus pass.${reason ? ` Reason: ${reason}` : ""}`);
      return pass;
    });
    const pass = await this.get(actor.institutionId, id);
    await tellFamily(actor.institutionId, row.student_id, decision === "APPROVE" ? `Bus pass approved: ${pass.routeName}` : `Bus pass not approved: ${pass.routeName}`, decision === "APPROVE" ? `From ${pass.stopName}, until ${pass.validTo}.${pass.invoiceNumber ? ` Fee ${pass.fee} taka, invoice ${pass.invoiceNumber}.` : ""}` : reason, `bus-pass:${id}`);
    return pass;
  },

  // `studentId` is set when the student or guardian takes their own request back.
  async cancel(actor: Actor, id: string, body: any, studentId?: string) {
    const reason = text(body?.reason, "Reason", 300, !studentId);
    await inTx(async (tx) => {
      const { rows: [pass] } = await tx.query("SELECT * FROM trn_passes WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      if (!pass || (studentId && pass.student_id !== studentId)) fail(404, "Pass not found.");
      if (studentId ? pass.status !== "ASKED" : pass.status !== "ACTIVE") fail(409, studentId ? "Only a request that waits can be taken back. Ask the office to stop a pass." : "Only a running pass can be stopped.");
      await tx.query("UPDATE trn_passes SET status = 'CANCELLED', reason = $2 WHERE id = $1", [id, reason || "Taken back"]);
      await audit(tx, actor, "transport.pass.cancel", "trn_pass", id, `Stopped a bus pass. ${reason}`);
    });
    return this.get(actor.institutionId, id);
  },

  async ofStudent(institutionId: string, studentId: string) {
    const { rows } = await postgresService.query(`${SELECT} WHERE p.institution_id = $1 AND p.student_id = $2 ORDER BY p.created_at DESC LIMIT 20`, [institutionId, studentId]);
    return Promise.all(rows.map(fromRow).map(async (pass: any) => ({ ...pass, qr: pass.status === "ACTIVE" ? await qrSvg(pass.code) : "" })));
  },
};
