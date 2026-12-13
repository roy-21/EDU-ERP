import { postgresService } from "../../database/postgres";
import { toMoney } from "../hostel/hostel.common";
import { todayBd } from "../academics/academics.common";
import { BorrowerType, shiftDate } from "./library.common";

// What the library's records say: circulation, readers, collection use, fines and digital use, and
// which titles to buy more of. All counts come from the loans, copies, reservations and events.

const n = (value: unknown) => Number(value ?? 0);

// Demand signals for buying more copies of a title, over the last 180 days:
// readers waiting now, and loans per copy held. A title is suggested when people are waiting for it
// or each copy went out at least DEMAND_PER_COPY times. The number to buy covers the queue, or
// brings loans per copy back to that level.
const DEMAND_PER_COPY = 4;

export const reportsService = {
  async overview(institutionId: string) {
    const today = todayBd();
    const yearAgo = shiftDate(today, -365);
    const [monthly, topTitles, categories, readers, never, copies, fines, digital, topDigital, demand, channels] = await Promise.all([
      postgresService.query(
        `WITH months AS (SELECT to_char(d, 'YYYY-MM') AS month FROM generate_series(date_trunc('month', $2::date) - INTERVAL '11 months', date_trunc('month', $2::date), INTERVAL '1 month') d)
         SELECT m.month,
           (SELECT COUNT(*) FROM lib_loans l WHERE l.institution_id = $1 AND to_char(l.issued_on, 'YYYY-MM') = m.month) AS issued,
           (SELECT COUNT(*) FROM lib_loans l WHERE l.institution_id = $1 AND to_char(l.returned_on, 'YYYY-MM') = m.month) AS returned,
           (SELECT COUNT(*) FROM lib_digital_events e WHERE e.institution_id = $1 AND to_char(e.at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM') = m.month) AS digital
         FROM months m ORDER BY m.month`, [institutionId, today]),
      postgresService.query(
        `SELECT b.id, b.title, b.author, b.total_copies, COUNT(l.id) AS loans FROM lib_loans l JOIN lib_books b ON b.id = l.book_id
         WHERE l.institution_id = $1 AND l.issued_on >= $2::date GROUP BY b.id ORDER BY loans DESC, b.title LIMIT 10`, [institutionId, yearAgo]),
      postgresService.query(
        `SELECT c.category, SUM(c.total_copies) AS copies, SUM(c.loans) AS loans FROM (
           SELECT COALESCE(NULLIF(b.category, ''), 'Uncategorised') AS category, b.total_copies,
             (SELECT COUNT(*) FROM lib_loans l WHERE l.book_id = b.id AND l.issued_on >= $2::date) AS loans
           FROM lib_books b WHERE b.institution_id = $1) c
         GROUP BY c.category ORDER BY loans DESC, copies DESC LIMIT 20`, [institutionId, yearAgo]),
      postgresService.query(
        `SELECT (SELECT COUNT(DISTINCT borrower_id) FROM lib_loans WHERE institution_id = $1 AND borrower_type = 'STUDENT' AND issued_on >= $2::date - 90) AS students_90,
           (SELECT COUNT(*) FROM acad_students WHERE institution_id = $1 AND status = 'ACTIVE') AS students,
           (SELECT COUNT(DISTINCT borrower_id) FROM lib_loans WHERE institution_id = $1 AND borrower_type = 'TEACHER' AND issued_on >= $2::date - 90) AS teachers_90,
           (SELECT COUNT(*) FROM acad_teachers WHERE institution_id = $1 AND status = 'ACTIVE') AS teachers,
           (SELECT COUNT(DISTINCT reader_key) FROM lib_digital_events WHERE institution_id = $1 AND reader_key <> 'public' AND at >= NOW() - INTERVAL '90 days') AS digital_90`,
        [institutionId, today]),
      postgresService.query(
        `SELECT b.id, b.title, b.author, b.total_copies, b.created_at FROM lib_books b
         WHERE b.institution_id = $1 AND b.total_copies > 0 AND b.created_at < NOW() - INTERVAL '180 days'
           AND NOT EXISTS (SELECT 1 FROM lib_loans l WHERE l.book_id = b.id AND l.issued_on >= $2::date)
         ORDER BY b.total_copies DESC, b.title LIMIT 50`, [institutionId, yearAgo]),
      postgresService.query("SELECT status, COUNT(*) AS n FROM lib_copies WHERE institution_id = $1 GROUP BY status", [institutionId]),
      postgresService.query(
        `SELECT fine_status, COUNT(*) AS loans, COALESCE(SUM(fine_amount), 0) AS amount FROM lib_loans WHERE institution_id = $1 AND fine_status <> 'NONE' GROUP BY fine_status`,
        [institutionId]),
      postgresService.query(
        `SELECT collection, status, COUNT(*) AS items, COALESCE(SUM(views), 0) AS views, COALESCE(SUM(downloads), 0) AS downloads
         FROM lib_digital_items WHERE institution_id = $1 GROUP BY collection, status`, [institutionId]),
      postgresService.query(
        `SELECT d.id, d.title, d.collection, COUNT(e.id) AS uses FROM lib_digital_events e JOIN lib_digital_items d ON d.id = e.item_id
         WHERE e.institution_id = $1 AND e.at >= NOW() - INTERVAL '90 days' GROUP BY d.id ORDER BY uses DESC LIMIT 10`, [institutionId]),
      postgresService.query(
        `SELECT b.id, b.title, b.author, b.total_copies,
           (SELECT COUNT(*) FROM lib_holds h WHERE h.book_id = b.id AND h.status = 'WAITING') AS waiting,
           (SELECT COUNT(*) FROM lib_loans l WHERE l.book_id = b.id AND l.issued_on >= $2::date) AS loans_180
         FROM lib_books b WHERE b.institution_id = $1`, [institutionId, shiftDate(today, -180)]),
      postgresService.query(
        `SELECT channel, COUNT(*) AS n FROM lib_loans WHERE institution_id = $1 AND issued_on >= $2::date GROUP BY channel`, [institutionId, yearAgo]),
    ]);

    const r = readers.rows[0];
    const statusCount = Object.fromEntries(copies.rows.map((row: any) => [row.status, n(row.n)]));
    const open = await postgresService.query(
      "SELECT COUNT(*) AS open, COUNT(*) FILTER (WHERE due_on < $2::date) AS overdue FROM lib_loans WHERE institution_id = $1 AND returned_on IS NULL", [institutionId, today]);
    const suggestions = demand.rows
      .map((row: any) => {
        const held = n(row.total_copies);
        const waiting = n(row.waiting);
        const perCopy = held ? n(row.loans_180) / held : n(row.loans_180);
        const forDemand = perCopy >= DEMAND_PER_COPY ? Math.ceil(n(row.loans_180) / DEMAND_PER_COPY) - held : 0;
        const buy = Math.max(waiting, forDemand, 0);
        const reasons = [waiting ? `${waiting} reader${waiting === 1 ? "" : "s"} waiting` : "", perCopy >= DEMAND_PER_COPY ? `${perCopy.toFixed(1)} loans per copy in 180 days` : ""].filter(Boolean);
        return { bookId: row.id, title: row.title, author: row.author, copies: held, waiting, loansPerCopy: Math.round(perCopy * 10) / 10, buy, reasons };
      })
      .filter((row: any) => row.buy > 0)
      .sort((a: any, b: any) => b.waiting - a.waiting || b.loansPerCopy - a.loansPerCopy)
      .slice(0, 25);

    return {
      asOf: today,
      monthly: monthly.rows.map((row: any) => ({ month: row.month, issued: n(row.issued), returned: n(row.returned), digital: n(row.digital) })),
      topTitles: topTitles.rows.map((row: any) => ({ bookId: row.id, title: row.title, author: row.author, copies: n(row.total_copies), loans: n(row.loans) })),
      categories: categories.rows.map((row: any) => ({ category: row.category, copies: n(row.copies), loans: n(row.loans) })),
      readers: {
        studentsActive: n(r.students_90), students: n(r.students), teachersActive: n(r.teachers_90), teachers: n(r.teachers), digitalReaders: n(r.digital_90),
        studentShare: n(r.students) ? Math.round((n(r.students_90) / n(r.students)) * 1000) / 10 : null,
      },
      neverBorrowed: never.rows.map((row: any) => ({ bookId: row.id, title: row.title, author: row.author, copies: n(row.total_copies) })),
      copies: statusCount,
      loans: { open: n(open.rows[0].open), overdue: n(open.rows[0].overdue), overdueRate: n(open.rows[0].open) ? Math.round((n(open.rows[0].overdue) / n(open.rows[0].open)) * 1000) / 10 : 0 },
      channels: Object.fromEntries(channels.rows.map((row: any) => [row.channel, n(row.n)])),
      fines: Object.fromEntries(fines.rows.map((row: any) => [row.fine_status, { loans: n(row.loans), amount: toMoney(row.amount) }])),
      digital: digital.rows.map((row: any) => ({ collection: row.collection, status: row.status, items: n(row.items), views: n(row.views), downloads: n(row.downloads) })),
      topDigital: topDigital.rows.map((row: any) => ({ itemId: row.id, title: row.title, collection: row.collection, uses: n(row.uses) })),
      buyMore: suggestions,
      rules: { demandPerCopy: DEMAND_PER_COPY, demandWindowDays: 180, neverBorrowedDays: 365 },
    };
  },

  // "Readers of this also borrowed": titles most often borrowed by the people who borrowed this one.
  async alsoBorrowed(institutionId: string, bookId: string, limit = 6) {
    const { rows } = await postgresService.query(
      `SELECT b.id, b.title, b.author, COUNT(DISTINCT (o.borrower_type, o.borrower_id)) AS readers,
         (SELECT COUNT(*) FROM lib_copies c WHERE c.book_id = b.id AND c.status = 'AVAILABLE') AS available
       FROM lib_loans l JOIN lib_loans o ON o.institution_id = l.institution_id AND o.borrower_type = l.borrower_type AND o.borrower_id = l.borrower_id AND o.book_id <> l.book_id
       JOIN lib_books b ON b.id = o.book_id
       WHERE l.institution_id = $1 AND l.book_id = $2 GROUP BY b.id ORDER BY readers DESC, b.title LIMIT $3`, [institutionId, bookId, limit]);
    return rows.map((row: any) => ({ bookId: row.id, title: row.title, author: row.author, readers: n(row.readers), available: n(row.available) }));
  },

  // Suggestions for one reader: what people who read the same books also read, then the most
  // borrowed titles of the last year. Titles they already had are left out.
  async forReader(institutionId: string, type: BorrowerType, borrowerId: string, limit = 8) {
    const { rows } = await postgresService.query(
      `WITH mine AS (SELECT DISTINCT book_id FROM lib_loans WHERE institution_id = $1 AND borrower_type = $2 AND borrower_id = $3),
       peers AS (SELECT DISTINCT borrower_type, borrower_id FROM lib_loans WHERE institution_id = $1 AND book_id IN (SELECT book_id FROM mine)
                 AND NOT (borrower_type = $2 AND borrower_id = $3)),
       scored AS (
         SELECT o.book_id, COUNT(DISTINCT (o.borrower_type, o.borrower_id)) * 10 AS score, 'Readers of your books also borrowed it' AS why FROM lib_loans o
         JOIN peers p ON p.borrower_type = o.borrower_type AND p.borrower_id = o.borrower_id
         WHERE o.institution_id = $1 AND o.book_id NOT IN (SELECT book_id FROM mine) GROUP BY o.book_id
         UNION ALL
         SELECT l.book_id, COUNT(*) AS score, 'Popular this year' FROM lib_loans l
         WHERE l.institution_id = $1 AND l.issued_on >= $4::date AND l.book_id NOT IN (SELECT book_id FROM mine) GROUP BY l.book_id)
       SELECT b.id, b.title, b.author, b.category, MAX(s.score) AS score, (ARRAY_AGG(s.why ORDER BY s.score DESC))[1] AS why,
         (SELECT COUNT(*) FROM lib_copies c WHERE c.book_id = b.id AND c.status = 'AVAILABLE') AS available
       FROM scored s JOIN lib_books b ON b.id = s.book_id WHERE b.total_copies > 0
       GROUP BY b.id ORDER BY score DESC, b.title LIMIT $5`,
      [institutionId, type, borrowerId, shiftDate(todayBd(), -365), limit]);
    return rows.map((row: any) => ({ bookId: row.id, title: row.title, author: row.author, category: row.category, why: row.why, available: n(row.available) }));
  },
};
