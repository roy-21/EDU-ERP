import { postgresService } from "../../database/postgres";
import { date, fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";
import { accountOf } from "./hr-career.service";
import { EMPLOYEES } from "./hr.service";

// Performance reviews. A round has criteria with weights. Each person writes about their own work
// first, then the reviewer scores 1 to 5. The person reads the result and may answer it.

type Criterion = { id: string; name: string; weight: number };
const DEFAULT_CRITERIA: Criterion[] = [{ id: "c1", name: "Quality of work", weight: 30 }, { id: "c2", name: "Keeping time and deadlines", weight: 25 }, { id: "c3", name: "Working with others", weight: 20 }, { id: "c4", name: "Learning and growth", weight: 25 }];
const cycleFromRow = (row: any) => ({
  id: row.id, name: row.name, fromOn: row.from_on, toOn: row.to_on, dueOn: row.due_on, criteria: row.criteria as Criterion[], status: row.status, total: Number(row.total || 0), done: Number(row.done || 0), selfDone: Number(row.self_done || 0), noReviewer: Number(row.no_reviewer || 0), average: row.average === null || row.average === undefined ? null : Number(row.average),
});
const CYCLE = `SELECT c.*, (SELECT COUNT(*) FROM hr_reviews r WHERE r.cycle_id = c.id) AS total, (SELECT COUNT(*) FROM hr_reviews r WHERE r.cycle_id = c.id AND r.status = 'DONE') AS done, (SELECT COUNT(*) FROM hr_reviews r WHERE r.cycle_id = c.id AND r.self_at IS NOT NULL) AS self_done,
  (SELECT COUNT(*) FROM hr_reviews r WHERE r.cycle_id = c.id AND r.reviewer_id IS NULL AND r.status <> 'DONE') AS no_reviewer, (SELECT ROUND(AVG(r.score), 2) FROM hr_reviews r WHERE r.cycle_id = c.id AND r.status = 'DONE') AS average FROM hr_review_cycles c`;

const REVIEW = `SELECT r.*, c.name AS cycle, c.criteria, c.from_on, c.to_on, c.due_on, c.status AS cycle_status, c.institution_id, e.full_name, e.employee_no, e.designation, e.department, u.full_name AS reviewer_name
  FROM hr_reviews r JOIN hr_review_cycles c ON c.id = r.cycle_id JOIN (${EMPLOYEES}) e ON e.institution_id = c.institution_id AND e.person_type = r.person_type AND e.id = r.person_id LEFT JOIN erp_users u ON u.id = r.reviewer_id`;
const reviewFromRow = (row: any) => ({
  id: row.id, cycleId: row.cycle_id, cycle: row.cycle, criteria: row.criteria as Criterion[], fromOn: row.from_on, toOn: row.to_on, dueOn: row.due_on, isOpen: row.cycle_status === "OPEN", personType: row.person_type, personId: row.person_id, fullName: row.full_name, employeeNo: row.employee_no, designation: row.designation, department: row.department,
  reviewerId: row.reviewer_id, reviewerName: row.reviewer_name || "", self: row.self_at ? { scores: row.self_scores, text: row.self_text, at: toIso(row.self_at) } : null, status: row.status,
  result: row.status === "DONE" ? { scores: row.scores, score: Number(row.score), strengths: row.strengths, improve: row.improve, at: toIso(row.done_at) } : null, seenAt: toIso(row.seen_at), answer: row.answer,
});

const scoresOf = (criteria: Criterion[], given: any): Record<string, number> =>
  Object.fromEntries(criteria.map((item) => [item.id, whole(given?.[item.id], item.name, 1, 5)]));

// What the records say about the round's time: attendance, leave, and for teachers their classes.
const evidence = async (row: any) => {
  const params = [row.institution_id, row.person_type, row.person_id, row.from_on, row.to_on];
  const { rows: [att] } = await postgresService.query("SELECT COUNT(*)::int AS counted, COUNT(*) FILTER (WHERE status = 'ABSENT')::int AS absent, COUNT(*) FILTER (WHERE status = 'LATE')::int AS late FROM hr_attendance WHERE institution_id = $1 AND person_type = $2 AND person_id = $3 AND day BETWEEN $4 AND $5", params);
  const { rows: [leave] } = await postgresService.query("SELECT COALESCE(SUM(LEAST(to_date, $5::date) - GREATEST(from_date, $4::date) + 1), 0)::int AS days FROM hr_leave_requests WHERE institution_id = $1 AND person_type = $2 AND person_id = $3 AND status = 'APPROVED' AND from_date <= $5::date AND to_date >= $4::date", params);
  const { rows: [classes] } = row.person_type === "TEACHER" ? await postgresService.query("SELECT COUNT(*)::int AS n FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id WHERE k.institution_id = $1 AND k.teacher_id = $2 AND se.starts_on <= $4::date AND se.ends_on >= $3::date", [row.institution_id, row.person_id, row.from_on, row.to_on]) : { rows: [null] };
  return { daysMarked: att.counted, absent: att.absent, late: att.late, leaveDays: leave.days, classes: classes ? classes.n : null };
};

const one = async (institutionId: string, id: string) => {
  const { rows: [row] } = await postgresService.query(`${REVIEW} WHERE c.institution_id = $1 AND r.id = $2`, [institutionId, id]);
  return row || fail(404, "Review not found.");
};

export const reviewsService = {
  defaults: () => DEFAULT_CRITERIA,
  async cycles(institutionId: string) {
    return (await postgresService.query(`${CYCLE} WHERE c.institution_id = $1 ORDER BY c.to_on DESC, c.created_at DESC`, [institutionId])).rows.map(cycleFromRow);
  },

  async start(actor: Actor, body: any) {
    const name = text(body?.name, "Name", 120, true), fromOn = date(body?.fromOn, "From", true) as string, toOn = date(body?.toOn, "To", true) as string, dueOn = date(body?.dueOn, "Finish by", true) as string;
    if (toOn < fromOn) fail(400, "The last day cannot be before the first.");
    if (dueOn < todayBd()) fail(400, "\"Finish by\" is in the past.");
    const given: any[] = Array.isArray(body?.criteria) && body.criteria.length ? body.criteria : DEFAULT_CRITERIA;
    if (given.length > 12) fail(400, "Use at most 12 criteria.");
    const criteria = given.map((item, index) => ({ id: `c${index + 1}`, name: text(item?.name, `Criterion ${index + 1}`, 120, true), weight: whole(item?.weight, `Weight of criterion ${index + 1}`, 1, 100) }));
    if (criteria.reduce((sum, item) => sum + item.weight, 0) !== 100) fail(400, "The weights must add up to 100.");
    const who = oneOf(body?.who, "For", ["ALL", "TEACHER", "STAFF"] as const, "ALL");
    const id = newId();
    const people = await inTx(async (tx) => {
      const { rows } = await tx.query(`SELECT person_type, id, employee_no FROM (${EMPLOYEES}) e WHERE e.institution_id = $1 AND e.status <> 'INACTIVE' AND ($2 = 'ALL' OR e.person_type = $2)`, [actor.institutionId, who]);
      if (!rows.length) fail(409, "There is nobody to review.");
      await tx.query("INSERT INTO hr_review_cycles (id, institution_id, name, from_on, to_on, due_on, criteria, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [id, actor.institutionId, name, fromOn, toOn, dueOn, JSON.stringify(criteria), actor.email]);
      for (const row of rows) await tx.query("INSERT INTO hr_reviews (id, cycle_id, person_type, person_id) VALUES ($1, $2, $3, $4)", [newId(), id, row.person_type, row.id]);
      await audit(tx, actor, "hr.review.start", "hr_review_cycle", id, `Started the review round ${name} for ${rows.length} people.`);
      return rows;
    });
    for (const person of people) {
      const userId = await accountOf(actor.institutionId, person.person_type, person.employee_no);
      if (userId) await notificationService.send([{ institutionId: actor.institutionId, userId, kind: "HR", title: `Review round: ${name}`, body: `Write about your work by ${dueOn}. Your reviewer reads it before giving a result.`, link: "/admin/hr/me?tab=reviews", refKey: `hr-review:${id}` }]);
    }
    return this.cycle(actor.institutionId, id);
  },

  async cycle(institutionId: string, id: string) {
    const { rows: [row] } = await postgresService.query(`${CYCLE} WHERE c.institution_id = $1 AND c.id = $2`, [institutionId, id]);
    if (!row) fail(404, "Review round not found.");
    const { rows } = await postgresService.query(`${REVIEW} WHERE r.cycle_id = $1 ORDER BY (r.status = 'DONE'), e.full_name`, [id]);
    return { ...cycleFromRow(row), reviews: rows.map(reviewFromRow) };
  },

  async close(actor: Actor, id: string, body: any) {
    const status = body?.open === true ? "OPEN" : "CLOSED";
    const { rowCount } = await postgresService.query("UPDATE hr_review_cycles SET status = $3 WHERE institution_id = $1 AND id = $2", [actor.institutionId, id, status]);
    if (!rowCount) fail(404, "Review round not found.");
    await audit(postgresService, actor, "hr.review.close", "hr_review_cycle", id, status === "OPEN" ? "Opened the round again." : "Closed the round.");
    return this.cycle(actor.institutionId, id);
  },

  // Staff accounts that can review.
  async reviewers(institutionId: string) {
    return (await postgresService.query("SELECT id, full_name AS name, username FROM erp_users WHERE institution_id = $1 AND status = 'ACTIVE' AND role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER') ORDER BY full_name LIMIT 1000", [institutionId])).rows;
  },
  async assign(actor: Actor, id: string, body: any) {
    const ids: string[] = Array.isArray(body?.reviewIds) ? body.reviewIds.map(String).slice(0, 2000) : [];
    if (!ids.length) fail(400, "Choose the people to review.");
    const { rows: [user] } = await postgresService.query("SELECT u.id, u.full_name, u.linked_type, u.linked_id FROM erp_users u WHERE u.institution_id = $1 AND u.id = $2 AND u.status = 'ACTIVE' AND u.role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER')", [actor.institutionId, body?.reviewerId]);
    if (!user) fail(400, "Choose a reviewer with a staff account.");
    const { rows } = await postgresService.query(
      `UPDATE hr_reviews r SET reviewer_id = $3 FROM hr_review_cycles c, (${EMPLOYEES}) e WHERE c.id = r.cycle_id AND c.institution_id = $1 AND c.id = $2 AND c.status = 'OPEN' AND r.id = ANY($4) AND r.status <> 'DONE' AND e.institution_id = c.institution_id AND e.person_type = r.person_type AND e.id = r.person_id
         AND NOT (e.person_type = $5 AND LOWER(e.employee_no) = LOWER($6)) RETURNING r.id`, [actor.institutionId, id, user.id, ids, user.linked_type || "", user.linked_id || ""]);
    if (!rows.length) fail(409, "Nobody was changed. People cannot review themselves, and finished reviews stay as they are.");
    await notificationService.send([{ institutionId: actor.institutionId, userId: user.id, kind: "HR", title: `You have ${rows.length} review(s) to write`, body: "They are on your own HR page, under Reviews and promotions.", link: "/admin/hr/me?tab=reviews", refKey: `hr-reviewer:${id}` }]);
    await audit(postgresService, actor, "hr.review.assign", "hr_review_cycle", id, `${user.full_name} reviews ${rows.length} people.`);
    return { ...(await this.cycle(actor.institutionId, id)), changed: rows.length };
  },

  // Mine: the ones about me, and the ones I must write.
  async mine(institutionId: string, userId: string, me: { type: string; id: string } | null) {
    const { rows: own } = me ? await postgresService.query(`${REVIEW} WHERE c.institution_id = $1 AND r.person_type = $2 AND r.person_id = $3 ORDER BY c.to_on DESC`, [institutionId, me.type, me.id]) : { rows: [] };
    const { rows: toWrite } = await postgresService.query(`${REVIEW} WHERE c.institution_id = $1 AND r.reviewer_id = $2 AND c.status = 'OPEN' ORDER BY (r.status = 'DONE'), e.full_name`, [institutionId, userId]);
    return { own: own.map(reviewFromRow), toWrite: toWrite.map(reviewFromRow) };
  },

  // For HR, the reviewer, or the person the review is about.
  async get(institutionId: string, id: string, who: { userId: string; me: { type: string; id: string } | null; hr: boolean }) {
    const row = await one(institutionId, id);
    const isOwn = Boolean(who.me && who.me.type === row.person_type && who.me.id === row.person_id);
    if (!who.hr && !isOwn && row.reviewer_id !== who.userId) fail(404, "Review not found.");
    return { ...reviewFromRow(row), isOwn, evidence: await evidence(row) };
  },

  async self(actor: Actor, id: string, me: { type: string; id: string } | null, body: any) {
    const row = await one(actor.institutionId, id);
    if (!me || me.type !== row.person_type || me.id !== row.person_id) fail(404, "Review not found.");
    if (row.cycle_status !== "OPEN" || row.status === "DONE") fail(409, "This review is finished.");
    await postgresService.query("UPDATE hr_reviews SET self_scores = $2, self_text = $3, self_at = NOW(), status = 'REVIEW' WHERE id = $1 AND status <> 'DONE'", [id, JSON.stringify(scoresOf(row.criteria, body?.scores)), text(body?.text, "What you did", 4000, true)]);
    if (row.reviewer_id) await notificationService.send([{ institutionId: actor.institutionId, userId: row.reviewer_id, kind: "HR", title: `${row.full_name} wrote about their work`, body: `${row.cycle}: the review can be written now.`, link: "/admin/hr/me?tab=reviews", refKey: `hr-self:${id}` }]);
    return reviewFromRow(await one(actor.institutionId, id));
  },

  async finish(actor: Actor, id: string, who: { me: { type: string; id: string } | null; hr: boolean }, body: any) {
    const row = await one(actor.institutionId, id);
    if (who.me && who.me.type === row.person_type && who.me.id === row.person_id) fail(403, "Nobody reviews themselves.");
    if (!who.hr && row.reviewer_id !== actor.userId) fail(404, "Review not found.");
    if (row.cycle_status !== "OPEN") fail(409, "This round is closed.");
    if (row.status === "DONE" && row.seen_at) fail(409, "The person has already read this review, so it stays.");
    const criteria = row.criteria as Criterion[], scores = scoresOf(criteria, body?.scores);
    const score = Math.round(criteria.reduce((sum, item) => sum + scores[item.id] * item.weight, 0)) / 100;
    await postgresService.query("UPDATE hr_reviews SET scores = $2, score = $3, strengths = $4, improve = $5, status = 'DONE', done_at = NOW(), reviewer_id = COALESCE(reviewer_id, $6) WHERE id = $1",
      [id, JSON.stringify(scores), score, text(body?.strengths, "What went well", 3000, true), text(body?.improve, "What to work on", 3000), actor.userId]);
    await audit(postgresService, actor, "hr.review.finish", "hr_review", id, `Wrote the review of ${row.full_name} in ${row.cycle}.`);
    const userId = await accountOf(actor.institutionId, row.person_type, row.employee_no);
    if (userId) await notificationService.send([{ institutionId: actor.institutionId, userId, kind: "HR", title: `Your review is ready: ${row.cycle}`, body: "Read it and answer if you want to.", link: "/admin/hr/me?tab=reviews", refKey: `hr-done:${id}` }]);
    return reviewFromRow(await one(actor.institutionId, id));
  },

  async seen(actor: Actor, id: string, me: { type: string; id: string } | null, body: any) {
    const row = await one(actor.institutionId, id);
    if (!me || me.type !== row.person_type || me.id !== row.person_id || row.status !== "DONE") fail(404, "Review not found.");
    await postgresService.query("UPDATE hr_reviews SET seen_at = COALESCE(seen_at, NOW()), answer = CASE WHEN $2 <> '' THEN $2 ELSE answer END WHERE id = $1", [id, text(body?.answer, "Answer", 2000)]);
    return reviewFromRow(await one(actor.institutionId, id));
  },
};
