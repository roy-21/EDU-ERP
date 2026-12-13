import { registerJob, runTracked } from "../monitoring/recorder";
import { postgresService } from "../../database/postgres";
import { deliverMessage } from "../applications/applications-notify.service";
import { todayBd } from "../academics/academics.common";
import { shiftDate } from "./library.common";
import { expireHolds, onHoldsReady } from "./library-holds.service";
import { filesService } from "./library-digital.service";
import { engagementService } from "./library-engagement.service";
import { finePaymentsService } from "./library-payments.service";
import { researchService } from "../research/research.service";

// The library's daily work: allocations not collected in time lapse (and the reader is told), readers are reminded two days
// before a book is due and once when it is overdue, readers are told when their reservation is
// ready, and uploads never attached to an item are cleared. Each reminder is sent once per stage.
// Without an institution it covers every institution except test ones ("test-..."), which their
// tests run themselves.

const SOON_DAYS = 2;

// A phone is used for SMS only where a query selected it and it looks like a number.
const cleanPhone = (raw: unknown) => {
  const digits = String(raw || "").replace(/[^\d+]/g, "");
  return /^\+?\d{10,15}$/.test(digits) ? digits : "";
};
const personOf = (row: any) => ({ id: row.person_id, email: row.email || "", name: row.borrower_name || "", phone: cleanPhone(row.phone) });

const contactJoin = `LEFT JOIN acad_students s ON x.borrower_type = 'STUDENT' AND s.id = x.borrower_id
  LEFT JOIN acad_teachers t ON x.borrower_type = 'TEACHER' AND t.id = x.borrower_id`;

// Tells readers about their allocations: the ticket and the days to collect the book, and, when it
// was not collected in time, that the allocation is cancelled. Each is sent once.
export const notifyAllocations = async (institutionId: string | null) => {
  const scope = institutionId ? "x.institution_id = $1" : "($1::text IS NULL AND x.institution_id NOT LIKE 'test-%')";
  let sent = 0;
  const ready = await postgresService.query(
    `SELECT x.id, x.institution_id, x.borrower_type, x.borrower_id, x.borrower_name, x.ready_until, x.ticket_no, b.title, tn.name AS brand,
       COALESCE(s.email, t.email) AS email, COALESCE(s.phone, t.phone) AS phone, x.borrower_id AS person_id
     FROM lib_holds x JOIN lib_books b ON b.id = x.book_id JOIN erp_tenants tn ON tn.id = x.institution_id ${contactJoin}
     WHERE ${scope} AND x.status = 'READY' AND NOT x.notified LIMIT 500`, [institutionId]);
  for (const row of ready.rows) {
    const subject = `Allocated to you: ${row.title} (ticket ${row.ticket_no})`;
    await deliverMessage(row.institution_id, personOf(row), {
      kind: "LIBRARY_HOLD_READY", sentBy: "Library", brand: row.brand || "Library", subject, title: subject,
      body: `Hello ${row.borrower_name},

"${row.title}" is allocated to you. Your ticket number is ${row.ticket_no}.

`
        + `Come to the library desk by ${row.ready_until} and show this ticket to take the book. If it is not collected by then, the allocation is cancelled `
        + `and the book goes to the next reader. Keep the ticket: you return the book with it too.`,
      rows: [["Book", row.title], ["Ticket", row.ticket_no], ["Collect by", row.ready_until]], path: row.borrower_type === "STUDENT" ? "/portal" : "/admin/library/my",
      sms: `Library: "${String(row.title).slice(0, 40)}" is allocated to you. Ticket ${row.ticket_no}. Collect by ${row.ready_until}.`,
    });
    await postgresService.query("UPDATE lib_holds SET notified = TRUE WHERE id = $1", [row.id]);
    sent += 1;
  }
  const lapsed = await postgresService.query(
    `SELECT x.id, x.institution_id, x.borrower_type, x.borrower_id, x.borrower_name, x.ready_until, x.ticket_no, b.title, tn.name AS brand,
       COALESCE(s.email, t.email) AS email, x.borrower_id AS person_id
     FROM lib_holds x JOIN lib_books b ON b.id = x.book_id JOIN erp_tenants tn ON tn.id = x.institution_id ${contactJoin}
     WHERE ${scope} AND x.status = 'EXPIRED' AND NOT x.expiry_notified LIMIT 500`, [institutionId]);
  for (const row of lapsed.rows) {
    const subject = `Allocation cancelled: ${row.title}`;
    await deliverMessage(row.institution_id, personOf(row), {
      kind: "LIBRARY_HOLD_EXPIRED", sentBy: "Library", brand: row.brand || "Library", subject, title: subject,
      body: `Hello ${row.borrower_name},

"${row.title}" (ticket ${row.ticket_no}) was kept for you until ${row.ready_until} but was not collected, so the allocation `
        + `is cancelled and the book went to the next reader. You can reserve it again.`,
      rows: [["Book", row.title], ["Ticket", row.ticket_no || "—"], ["Was kept until", row.ready_until]], path: row.borrower_type === "STUDENT" ? "/portal" : "/admin/library/my",
    });
    await postgresService.query("UPDATE lib_holds SET expiry_notified = TRUE WHERE id = $1", [row.id]);
    sent += 1;
  }
  return sent;
};

// On the last day to collect an allocated book, the reader is reminded once: "today is the last
// day". The hourly run sends it from LIBRARY_LAST_DAY_HOUR (default 8 in the morning, Dhaka time),
// not at midnight. A run for one institution (the button, and tests) sends it at any hour.
const LAST_DAY_HOUR = Number(process.env.LIBRARY_LAST_DAY_HOUR || 8);
const dhakaHour = () => new Date(Date.now() + 6 * 3_600_000).getUTCHours();
export const remindLastDay = async (institutionId: string | null) => {
  if (!institutionId && dhakaHour() < LAST_DAY_HOUR) return 0;
  const scope = institutionId ? "x.institution_id = $1" : "($1::text IS NULL AND x.institution_id NOT LIKE 'test-%')";
  const { rows } = await postgresService.query(
    `SELECT x.id, x.institution_id, x.borrower_type, x.borrower_id, x.borrower_name, x.ready_until, x.ticket_no, b.title, tn.name AS brand,
       COALESCE(s.email, t.email) AS email, COALESCE(s.phone, t.phone) AS phone, x.borrower_id AS person_id
     FROM lib_holds x JOIN lib_books b ON b.id = x.book_id JOIN erp_tenants tn ON tn.id = x.institution_id ${contactJoin}
     WHERE ${scope} AND x.status = 'READY' AND x.ready_until = $2::date AND NOT x.last_day_notified LIMIT 500`, [institutionId, todayBd()]);
  for (const row of rows) {
    const subject = `Today is the last day to collect: ${row.title}`;
    await deliverMessage(row.institution_id, personOf(row), {
      kind: "LIBRARY_HOLD_LAST_DAY", sentBy: "Library", brand: row.brand || "Library", subject, title: subject,
      body: `Hello ${row.borrower_name},\n\nToday (${row.ready_until}) is the last day to collect "${row.title}". Show ticket ${row.ticket_no} at the library desk today. `
        + `After today the allocation is cancelled and the book goes to the next reader.`,
      rows: [["Book", row.title], ["Ticket", row.ticket_no || "—"], ["Last day", row.ready_until]], path: row.borrower_type === "STUDENT" ? "/portal" : "/admin/library/my",
      sms: `Library: today is the last day to collect "${String(row.title).slice(0, 40)}". Ticket ${row.ticket_no}.`,
    });
    await postgresService.query("UPDATE lib_holds SET last_day_notified = TRUE WHERE id = $1", [row.id]);
  }
  return rows.length;
};

// An allocation is announced a moment after it is made (after its transaction has committed), not
// at the next hourly run. Test institutions are left to their tests.
const pending = new Set<string>();
onHoldsReady((institutionId) => {
  if (institutionId.startsWith("test-") || pending.has(institutionId)) return;
  pending.add(institutionId);
  setTimeout(() => {
    pending.delete(institutionId);
    notifyAllocations(institutionId).catch((err) => console.warn("[Library] allocation notice:", err.message));
  }, 2000).unref();
});

export const runLibraryJobs = async (institutionId: string | null = null) => {
  const scope = institutionId ? "x.institution_id = $1" : "($1::text IS NULL AND x.institution_id NOT LIKE 'test-%')";
  const today = todayBd();
  const expired = await expireHolds(institutionId);
  let reminders = 0;

  const loans = await postgresService.query(
    `SELECT x.id, x.institution_id, x.borrower_type, x.borrower_id, x.borrower_name, x.due_on, x.reminded, b.title, tn.name AS brand,
       COALESCE(s.email, t.email) AS email, x.borrower_id AS person_id,
       CASE WHEN x.due_on < $2::date THEN 'LATE' ELSE 'SOON' END AS stage
     FROM lib_loans x JOIN lib_books b ON b.id = x.book_id JOIN erp_tenants tn ON tn.id = x.institution_id
     LEFT JOIN lib_settings ls ON ls.institution_id = x.institution_id ${contactJoin}
     WHERE ${scope} AND x.returned_on IS NULL AND COALESCE(ls.reminders, TRUE)
       AND ((x.due_on < $2::date AND x.reminded <> 'LATE') OR (x.due_on BETWEEN $2::date AND $3::date AND x.reminded = ''))
     ORDER BY x.due_on LIMIT 500`,
    [institutionId, today, shiftDate(today, SOON_DAYS)]);
  for (const row of loans.rows) {
    const late = row.stage === "LATE";
    const subject = late ? `Overdue: ${row.title}` : `Due soon: ${row.title}`;
    await deliverMessage(row.institution_id, personOf(row), {
      kind: late ? "LIBRARY_OVERDUE" : "LIBRARY_DUE_SOON", sentBy: "Library", brand: row.brand || "Library", subject, title: subject,
      body: late
        ? `Hello ${row.borrower_name},\n\n"${row.title}" was due back on ${row.due_on}. Please return it to the library; a fine is added for each late day.`
        : `Hello ${row.borrower_name},\n\n"${row.title}" is due back on ${row.due_on}. Return or renew it before then to avoid a fine.`,
      rows: [["Book", row.title], ["Due", row.due_on]], path: row.borrower_type === "STUDENT" ? "/portal" : "/admin/library",
    });
    await postgresService.query("UPDATE lib_loans SET reminded = $2 WHERE id = $1", [row.id, row.stage]);
    reminders += 1;
  }

  reminders += await notifyAllocations(institutionId);
  reminders += await remindLastDay(institutionId);
  const paymentsChecked = await finePaymentsService.reconcileOpen(institutionId);

  // Research uploads never attached to a paper go too (the research module has no jobs of its own).
  const cleared = institutionId ? 0 : (await filesService.clearUnattached()) + (await researchService.clearUnattached());
  if (!institutionId) await engagementService.clearOldSessions();
  return { expiredHolds: expired, messages: reminders, clearedFiles: cleared, paymentsChecked };
};

let busy = false;
export const startLibraryScheduler = () => {
  const minutes = Number(process.env.LIBRARY_JOBS_MINUTES || 60);
  if (minutes <= 0) return;
  registerJob("library", "Library: reminders and reservations", minutes * 60);
  setInterval(async () => {
    if (busy || !postgresService.isLive()) return;
    busy = true;
    try {
      await runTracked("library", () => runLibraryJobs());
    } catch (err: any) {
      console.warn("[Library]", err.message);
    } finally {
      busy = false;
    }
  }, minutes * 60_000).unref();
  console.log(`[Library] Reminders and reservation expiry run every ${minutes} min.`);
};
