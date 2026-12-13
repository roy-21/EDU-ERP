import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { fail, inTx, oneOf, text, whole } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";

// Elections, referendums and surveys. Who may vote is a list of accounts (the roll) fixed when the
// ballot is published. In a secret ballot the paper carries no name, account or time; the roll only
// says that somebody has voted. Until it closes, managers of an election see the turnout, not the count.

export const BALLOT_KINDS = ["STUDENT_ELECTION", "TEACHER_ELECTION", "REFERENDUM", "SURVEY"] as const;
type BallotKind = (typeof BALLOT_KINDS)[number];
const PEOPLE = ["STUDENT", "TEACHER", "STAFF", "GUARDIAN"] as const;
const QUESTION_KINDS = ["CHOICE", "RATING", "TEXT"] as const;
// Below this many papers a secret ballot shows no figures, because they would point at people.
const FEWEST = 3;

const moment = (value: unknown, label: string): Date => {
  const at = new Date(String(value || ""));
  if (!value || Number.isNaN(at.getTime())) return fail(400, `${label} must be a date and time.`);
  return at;
};
const stateOf = (row: any) => (row.status !== "PUBLISHED" ? row.status : row.opens_at > new Date() ? "SOON" : row.closes_at > new Date() ? "OPEN" : "CLOSED");

// ---- Who may vote ---------------------------------------------------------------------

type Audience = { who: string[]; departmentIds: string[]; programIds: string[]; sectionIds: string[] };
const audienceOf = (kind: BallotKind, body: any): Audience => {
  const list = (value: unknown) => (Array.isArray(value) ? [...new Set(value.map(String))].slice(0, 200) : []);
  const who = kind === "STUDENT_ELECTION" ? ["STUDENT"] : kind === "TEACHER_ELECTION" ? ["TEACHER"] : list(body?.who).map((item) => oneOf(item, "Who may vote", PEOPLE));
  if (!who.length) fail(400, "Choose who may vote.");
  return { who, departmentIds: list(body?.departmentIds), programIds: who.includes("STUDENT") ? list(body?.programIds) : [], sectionIds: who.includes("STUDENT") ? list(body?.sectionIds) : [] };
};

// Active accounts that fit. Departments narrow students and teachers; programs and sections narrow students.
const ELIGIBLE = `
  SELECT u.id, u.full_name, CASE WHEN s.id IS NOT NULL THEN 'STUDENT' WHEN t.id IS NOT NULL THEN 'TEACHER' WHEN u.role = 'GUARDIAN' OR u.linked_type = 'GUARDIAN' THEN 'GUARDIAN' ELSE 'STAFF' END AS person
  FROM erp_users u
  LEFT JOIN acad_students s ON u.linked_type = 'STUDENT' AND s.institution_id = u.institution_id AND LOWER(s.student_no) = LOWER(u.linked_id)
  LEFT JOIN acad_programs p ON p.id = s.program_id
  LEFT JOIN acad_teachers t ON u.linked_type = 'TEACHER' AND t.institution_id = u.institution_id AND LOWER(t.employee_no) = LOWER(u.linked_id)
  WHERE u.institution_id = $1 AND u.status = 'ACTIVE' AND u.role NOT IN ('NOT_SYSTEM_USER', 'SUPER_ADMIN') AND (u.role <> 'STUDENT' OR s.id IS NOT NULL)
    AND (   'STUDENT' = ANY($2) AND s.id IS NOT NULL AND s.status = 'ACTIVE' AND (CARDINALITY($3::text[]) = 0 OR p.department_id = ANY($3)) AND (CARDINALITY($4::text[]) = 0 OR s.program_id = ANY($4)) AND (CARDINALITY($5::text[]) = 0 OR s.section_id = ANY($5))
         OR 'TEACHER' = ANY($2) AND t.id IS NOT NULL AND (CARDINALITY($3::text[]) = 0 OR t.department_id = ANY($3))
         OR 'GUARDIAN' = ANY($2) AND (u.role = 'GUARDIAN' OR u.linked_type = 'GUARDIAN')
         OR 'STAFF' = ANY($2) AND s.id IS NULL AND t.id IS NULL AND u.role NOT IN ('STUDENT', 'GUARDIAN') AND COALESCE(u.linked_type, '') <> 'GUARDIAN')`;
const eligible = async (db: PoolClient | typeof postgresService, institutionId: string, audience: Audience) =>
  (await db.query(ELIGIBLE, [institutionId, audience.who, audience.departmentIds, audience.programIds, audience.sectionIds])).rows;

// ---- Reading --------------------------------------------------------------------------

const SELECT = `SELECT b.*, (SELECT COUNT(*)::int FROM vote_roll r WHERE r.ballot_id = b.id) AS voters, (SELECT COUNT(*)::int FROM vote_roll r WHERE r.ballot_id = b.id AND r.has_voted) AS voted,
    (SELECT COUNT(*)::int FROM vote_questions q WHERE q.ballot_id = b.id) AS questions FROM vote_ballots b`;
const fromRow = (row: any) => ({
  id: row.id, kind: row.kind as BallotKind, title: row.title, description: row.description, audience: row.audience as Audience, opensAt: toIso(row.opens_at), closesAt: toIso(row.closes_at), isSecret: row.is_secret,
  quorum: row.quorum, passPercent: row.pass_percent, state: stateOf(row), statusNote: row.status_note, resultsAt: toIso(row.results_at), voters: row.voters, voted: row.voted, questionCount: row.questions, createdBy: row.created_by, createdAt: toIso(row.created_at),
});
const questionsOf = async (db: PoolClient | typeof postgresService, ballotId: string) => {
  const { rows: questions } = await db.query("SELECT * FROM vote_questions WHERE ballot_id = $1 ORDER BY position", [ballotId]);
  const { rows: options } = await db.query("SELECT o.* FROM vote_options o JOIN vote_questions q ON q.id = o.question_id WHERE q.ballot_id = $1 ORDER BY o.position", [ballotId]);
  return questions.map((row: any) => ({
    id: row.id, text: row.body, kind: row.kind, maxChoices: row.max_choices, isRequired: row.is_required,
    options: options.filter((item: any) => item.question_id === row.id).map((item: any) => ({ id: item.id, label: item.label, detail: item.detail })),
  }));
};
const load = async (db: PoolClient | typeof postgresService, institutionId: string, id: string, lock = false) => {
  const { rows: [row] } = await db.query(lock ? "SELECT * FROM vote_ballots WHERE institution_id = $1 AND id = $2 FOR UPDATE" : `${SELECT} WHERE b.institution_id = $1 AND b.id = $2`, [institutionId, id]);
  return row || fail(404, "This vote was not found.");
};

// ---- Counting -------------------------------------------------------------------------

// A fingerprint of every paper, taken the first time the closed ballot is counted.
const sealOf = async (ballotId: string) => {
  const { rows } = await postgresService.query(
    `SELECT p.receipt_hash || ':' || COALESCE(STRING_AGG(a.question_id || '=' || COALESCE(a.option_id, '') || '/' || COALESCE(a.rating::text, '') || '/' || MD5(a.body), ',' ORDER BY a.question_id, a.option_id), '') AS line
     FROM vote_papers p LEFT JOIN vote_answers a ON a.paper_id = p.id WHERE p.ballot_id = $1 GROUP BY p.id, p.receipt_hash`, [ballotId]);
  return createHash("sha256").update(rows.map((row: any) => row.line).sort().join("\n")).digest("hex");
};

const countOf = async (row: any) => {
  const questions = await questionsOf(postgresService, row.id);
  const { rows: [box] } = await postgresService.query("SELECT COUNT(*)::int AS papers FROM vote_papers WHERE ballot_id = $1", [row.id]);
  const { rows: counts } = await postgresService.query("SELECT a.question_id, a.option_id, a.rating, COUNT(*)::int AS n FROM vote_answers a JOIN vote_papers p ON p.id = a.paper_id WHERE p.ballot_id = $1 AND (a.option_id IS NOT NULL OR a.rating IS NOT NULL) GROUP BY 1, 2, 3", [row.id]);
  const { rows: answered } = await postgresService.query("SELECT a.question_id, COUNT(DISTINCT a.paper_id)::int AS n FROM vote_answers a JOIN vote_papers p ON p.id = a.paper_id WHERE p.ballot_id = $1 GROUP BY 1", [row.id]);
  const tooFew = row.is_secret && box.papers < FEWEST;
  // Written answers come in the order of their words, so their order says nothing about who wrote them.
  const { rows: texts } = tooFew ? { rows: [] } : await postgresService.query("SELECT a.question_id, a.body, u.full_name FROM vote_answers a JOIN vote_papers p ON p.id = a.paper_id LEFT JOIN erp_users u ON u.id = p.user_id WHERE p.ballot_id = $1 AND a.body <> '' ORDER BY a.body LIMIT 2000", [row.id]);
  const turnout = row.voters ? Math.round((row.voted / row.voters) * 1000) / 10 : 0;
  const quorumMet = row.quorum === null || turnout >= row.quorum;
  return {
    papers: box.papers as number, turnout, quorumMet, tooFew,
    questions: tooFew ? [] : questions.map((question: any) => {
      const total = answered.find((item: any) => item.question_id === question.id)?.n || 0;
      const mine = counts.filter((item: any) => item.question_id === question.id);
      if (question.kind === "TEXT") return { ...question, options: undefined, answered: total, texts: texts.filter((item: any) => item.question_id === question.id).map((item: any) => ({ text: item.body, by: row.is_secret ? "" : item.full_name || "" })) };
      if (question.kind === "RATING") {
        const ratings = [1, 2, 3, 4, 5].map((value) => ({ value, votes: mine.find((item: any) => item.rating === value)?.n || 0 }));
        return { ...question, options: undefined, answered: total, ratings, average: total ? Math.round((ratings.reduce((sum, item) => sum + item.value * item.votes, 0) / total) * 100) / 100 : null };
      }
      const options = question.options.map((option: any) => {
        const votes = mine.find((item: any) => item.option_id === option.id)?.n || 0;
        return { ...option, votes, percent: total ? Math.round((votes / total) * 1000) / 10 : 0 };
      });
      let outcome: any = null;
      if (row.kind === "REFERENDUM") {
        const [yes] = options;
        outcome = { passed: quorumMet && total > 0 && yes.percent >= row.pass_percent, text: !quorumMet ? `Not enough people voted (${turnout}% of the needed ${row.quorum}%).` : yes.percent >= row.pass_percent && total ? `${yes.label} has ${yes.percent}%, and ${row.pass_percent}% was needed.` : `${yes.label} has ${yes.percent}%, less than the needed ${row.pass_percent}%.` };
      } else if (row.kind !== "SURVEY") {
        const places = question.maxChoices, sorted = [...options].sort((a, b) => b.votes - a.votes), edge = sorted[places - 1]?.votes ?? 0;
        // Everyone above the last place is elected; people level on the last place are a tie if they do not all fit.
        const level = sorted.filter((item) => item.votes === edge && edge > 0), above = sorted.filter((item) => item.votes > edge);
        const tie = above.length + level.length > places;
        const elected = quorumMet ? [...above, ...(tie ? [] : level)] : [];
        outcome = { elected: elected.map((item) => item.id), tied: quorumMet && tie ? level.map((item) => item.id) : [], text: !quorumMet ? `Not enough people voted (${turnout}% of the needed ${row.quorum}%).` : tie ? "A tie for the last place. The election rules of the institution decide it." : "" };
      }
      return { ...question, options, answered: total, outcome };
    }),
  };
};

const tell = (institutionId: string, userIds: string[], title: string, body: string, refKey: string) =>
  notificationService.send(userIds.map((userId) => ({ institutionId, userId, kind: "VOTING", title, body, link: "/portal?tab=voting", refKey })));

// The same notice opens in the portal for students and guardians, and on the voting page for the others.
const tellRoll = async (ballot: any, title: string, body: string, refKey: string, onlyWaiting = false) => {
  const { rows } = await postgresService.query(`SELECT u.id, u.role, u.linked_type FROM vote_roll r JOIN erp_users u ON u.id = r.user_id WHERE r.ballot_id = $1 AND u.status = 'ACTIVE' ${onlyWaiting ? "AND NOT r.has_voted" : ""}`, [ballot.id]);
  const portal = (row: any) => ["STUDENT", "GUARDIAN"].includes(row.role) || ["STUDENT", "GUARDIAN"].includes(row.linked_type);
  await tell(ballot.institution_id, rows.filter(portal).map((row: any) => row.id), title, body, refKey);
  const staff = rows.filter((row: any) => !portal(row));
  await notificationService.send(staff.map((row: any) => ({ institutionId: ballot.institution_id, userId: row.id, kind: "VOTING", title, body, link: "/admin/voting/vote", refKey })));
  return rows.length;
};

// ---- Managing -------------------------------------------------------------------------

const questionsFrom = (kind: BallotKind, body: any) => {
  const raw = Array.isArray(body?.questions) ? body.questions : [];
  if (!raw.length || raw.length > 50) fail(400, kind === "SURVEY" ? "Add 1 to 50 questions." : "Add at least one post with candidates.");
  if (kind === "REFERENDUM" && raw.length !== 1) fail(400, "A referendum asks one question.");
  return raw.map((item: any, index: number) => {
    const label = `Question ${index + 1}`;
    const type = kind === "SURVEY" ? oneOf(item?.kind, label, QUESTION_KINDS, "CHOICE") : "CHOICE";
    const options = type !== "CHOICE" ? [] : (Array.isArray(item?.options) ? item.options : []).map((option: any, at: number) => ({ label: text(option?.label, `${label}, choice ${at + 1}`, 200, true), detail: text(option?.detail, `${label}, details`, 2000) }));
    if (type === "CHOICE" && (options.length < (kind === "SURVEY" || kind === "REFERENDUM" ? 2 : 1) || options.length > 60)) fail(400, kind.endsWith("ELECTION") ? `${label}: add 1 to 60 candidates.` : `${label}: add 2 to 60 choices.`);
    if (new Set(options.map((option: any) => option.label.toLowerCase())).size !== options.length) fail(400, `${label}: the same choice is there twice.`);
    const maxChoices = type === "CHOICE" && kind !== "REFERENDUM" ? whole(item?.maxChoices ?? 1, kind === "SURVEY" ? `${label}: most choices` : `${label}: places to fill`, 1, options.length) : 1;
    return { body: text(item?.text, label, 500, true), kind: type, maxChoices, isRequired: kind === "REFERENDUM" || item?.isRequired === true, options };
  });
};

export const votingService = {
  async list(institutionId: string, filters: { kind?: string; secret?: boolean }) {
    const { rows } = await postgresService.query(`${SELECT} WHERE b.institution_id = $1 AND ($2 = '' OR b.kind = $2) AND (NOT $3::boolean OR b.is_secret) ORDER BY (b.status = 'PUBLISHED' AND b.closes_at > NOW()) DESC, b.created_at DESC LIMIT 300`, [institutionId, filters.kind || "", filters.secret === true]);
    return rows.map(fromRow);
  },

  async get(institutionId: string, id: string) {
    const row = await load(postgresService, institutionId, id);
    return { ...fromRow(row), questions: await questionsOf(postgresService, id), eligible: row.status === "DRAFT" ? (await eligible(postgresService, institutionId, row.audience)).length : null };
  },

  async save(actor: Actor, id: string | null, body: any) {
    const kind = oneOf(body?.kind, "Kind", BALLOT_KINDS);
    const title = text(body?.title, "Title", 200, true);
    const opensAt = moment(body?.opensAt, "Opens"), closesAt = moment(body?.closesAt, "Closes");
    if (closesAt <= opensAt) fail(400, "Voting must close after it opens.");
    if (closesAt <= new Date()) fail(400, "The closing time is in the past.");
    const audience = audienceOf(kind, body?.audience);
    const questions = questionsFrom(kind, body);
    const empty = (value: unknown) => value === null || value === undefined || value === "";
    const quorum = kind === "SURVEY" || empty(body?.quorum) ? null : whole(body.quorum, "Lowest turnout", 1, 100);
    const pass = kind === "REFERENDUM" ? whole(empty(body?.passPercent) ? 51 : body.passPercent, "Needed to pass", 1, 100) : null;
    // Elections and referendums are always secret; a survey may ask with names, and says so to everyone.
    const secret = kind !== "SURVEY" || body?.isSecret !== false;
    const key = id || newId();
    await inTx(async (tx) => {
      if (id) {
        const before = await load(tx, actor.institutionId, id, true);
        if (before.status !== "DRAFT") fail(409, "This vote is published, so its questions are fixed. Cancel it and make a new one.");
        await tx.query("UPDATE vote_ballots SET kind = $2, title = $3, description = $4, audience = $5, opens_at = $6, closes_at = $7, is_secret = $8, quorum = $9, pass_percent = $10 WHERE id = $1", [id, kind, title, text(body?.description, "Description", 4000), JSON.stringify(audience), opensAt, closesAt, secret, quorum, pass]);
        await tx.query("DELETE FROM vote_questions WHERE ballot_id = $1", [id]);
      } else {
        await tx.query("INSERT INTO vote_ballots (id, institution_id, kind, title, description, audience, opens_at, closes_at, is_secret, quorum, pass_percent, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
          [key, actor.institutionId, kind, title, text(body?.description, "Description", 4000), JSON.stringify(audience), opensAt, closesAt, secret, quorum, pass, actor.email]);
      }
      for (const [index, question] of questions.entries()) {
        const questionId = newId();
        await tx.query("INSERT INTO vote_questions (id, ballot_id, position, body, kind, max_choices, is_required) VALUES ($1, $2, $3, $4, $5, $6, $7)", [questionId, key, index, question.body, question.kind, question.maxChoices, question.isRequired]);
        for (const [at, option] of question.options.entries()) await tx.query("INSERT INTO vote_options (id, question_id, position, label, detail) VALUES ($1, $2, $3, $4, $5)", [newId(), questionId, at, option.label, option.detail]);
      }
      await audit(tx, actor, "voting.save", "vote_ballot", key, `Saved ${title}.`);
    });
    return this.get(actor.institutionId, key);
  },

  async remove(actor: Actor, id: string) {
    const row = await load(postgresService, actor.institutionId, id);
    if (row.status !== "DRAFT") fail(409, "Only a draft can be deleted.");
    await postgresService.query("DELETE FROM vote_ballots WHERE id = $1 AND status = 'DRAFT'", [id]);
    await audit(postgresService, actor, "voting.delete", "vote_ballot", id, `Deleted ${row.title}.`);
    return { deleted: true };
  },

  async publish(actor: Actor, id: string) {
    const row = await inTx(async (tx) => {
      const ballot = await load(tx, actor.institutionId, id, true);
      if (ballot.status !== "DRAFT") fail(409, "This vote is already published.");
      if (ballot.closes_at <= new Date()) fail(409, "The closing time has passed. Change it first.");
      const people = await eligible(tx, actor.institutionId, ballot.audience);
      if (!people.length) fail(409, "Nobody with an account fits, so nobody could vote. Check who may vote, and that they have accounts.");
      await tx.query("INSERT INTO vote_roll (ballot_id, user_id) SELECT $1, UNNEST($2::text[])", [id, people.map((item: any) => item.id)]);
      await tx.query("UPDATE vote_ballots SET status = 'PUBLISHED' WHERE id = $1", [id]);
      await audit(tx, actor, "voting.publish", "vote_ballot", id, `Published ${ballot.title} for ${people.length} voter(s).`);
      return ballot;
    });
    const when = (at: Date) => at.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    await tellRoll(row, row.title, `${row.opens_at > new Date() ? `Opens ${when(row.opens_at)}. ` : "Open now. "}Closes ${when(row.closes_at)}.`, `vote:${id}`);
    return this.get(actor.institutionId, id);
  },

  // Adds people who joined after publishing. Nobody is taken off, so a vote already given stays valid.
  async updateRoll(actor: Actor, id: string) {
    return inTx(async (tx) => {
      const ballot = await load(tx, actor.institutionId, id, true);
      if (!["SOON", "OPEN"].includes(stateOf(ballot))) fail(409, "The voter list can change only before voting closes.");
      const people = await eligible(tx, actor.institutionId, ballot.audience);
      const done = await tx.query("INSERT INTO vote_roll (ballot_id, user_id) SELECT $1, UNNEST($2::text[]) ON CONFLICT DO NOTHING", [id, people.map((item: any) => item.id)]);
      await audit(tx, actor, "voting.roll", "vote_ballot", id, `Added ${done.rowCount} voter(s) to ${ballot.title}.`);
      return { added: done.rowCount };
    });
  },

  async roll(institutionId: string, id: string, search: string) {
    await load(postgresService, institutionId, id);
    const { rows } = await postgresService.query(
      "SELECT u.full_name, u.username, r.has_voted FROM vote_roll r JOIN erp_users u ON u.id = r.user_id WHERE r.ballot_id = $1 AND ($2 = '' OR u.full_name ILIKE '%' || $2 || '%' OR u.username ILIKE '%' || $2 || '%') ORDER BY u.full_name LIMIT 500", [id, search.replace(/[%_\\]/g, "\\$&")]);
    return rows.map((row: any) => ({ name: row.full_name, username: row.username, hasVoted: row.has_voted }));
  },

  async remind(actor: Actor, id: string) {
    const row = await load(postgresService, actor.institutionId, id);
    if (stateOf(row) !== "OPEN") fail(409, "Reminders are sent only while voting is open.");
    const people = await tellRoll(row, `You have not voted yet: ${row.title}`, "It takes a minute.", `vote-remind:${id}:${new Date().toISOString().slice(0, 10)}`, true);
    await audit(postgresService, actor, "voting.remind", "vote_ballot", id, `Reminded ${people} voter(s) of ${row.title}.`);
    return { reminded: people };
  },

  // A later closing time, closing now, or calling it off. Each needs a reason everyone can read.
  async change(actor: Actor, id: string, body: any) {
    const action = oneOf(body?.action, "Action", ["EXTEND", "CLOSE", "CANCEL"] as const);
    const reason = text(body?.reason, "Reason", 500, true);
    await inTx(async (tx) => {
      const row = await load(tx, actor.institutionId, id, true);
      const state = stateOf(row);
      if (!["SOON", "OPEN"].includes(state)) fail(409, "Voting has already ended.");
      if (action === "EXTEND") {
        const closesAt = moment(body?.closesAt, "New closing time");
        if (closesAt <= row.closes_at) fail(400, "The new closing time must be later than the old one.");
        await tx.query("UPDATE vote_ballots SET closes_at = $2, status_note = $3 WHERE id = $1", [id, closesAt, `Extended: ${reason}`]);
      } else if (action === "CLOSE") {
        if (state === "SOON") fail(409, "Voting has not opened. Cancel it instead.");
        await tx.query("UPDATE vote_ballots SET closes_at = NOW(), status_note = $2 WHERE id = $1", [id, `Closed early: ${reason}`]);
      } else await tx.query("UPDATE vote_ballots SET status = 'CANCELLED', status_note = $2 WHERE id = $1", [id, reason]);
      await audit(tx, actor, `voting.${action.toLowerCase()}`, "vote_ballot", id, `${action} ${row.title}. Reason: ${reason}`);
    });
    return this.get(actor.institutionId, id);
  },

  async results(institutionId: string, id: string) {
    const row = await load(postgresService, institutionId, id);
    const ballot = fromRow(row);
    if (ballot.state === "DRAFT" || ballot.state === "SOON" || ballot.state === "CANCELLED") fail(409, "There is nothing to count.");
    const turnout = row.voters ? Math.round((row.voted / row.voters) * 1000) / 10 : 0;
    if (ballot.state === "OPEN" && row.kind !== "SURVEY") return { ballot, open: true, count: { papers: row.voted, turnout, quorumMet: null, tooFew: false, questions: [] }, sealOk: null };
    const count = await countOf(row);
    if (ballot.state === "OPEN") return { ballot, open: true, count, sealOk: null };
    const seal = await sealOf(id);
    if (!row.seal) await postgresService.query("UPDATE vote_ballots SET seal = $2 WHERE id = $1 AND seal IS NULL", [id, seal]);
    // The papers in the box must be as many as the people who voted, and the same as when first counted.
    return { ballot, open: false, count, sealOk: (!row.seal || row.seal === seal) && count.papers === row.voted };
  },

  async publishResults(actor: Actor, id: string, publish: boolean) {
    const { ballot, sealOk, count } = await this.results(actor.institutionId, id);
    if (ballot.state !== "CLOSED") fail(409, "Results are published after voting closes.");
    if (publish && sealOk === false) fail(409, "The papers changed after they were first counted, so the result cannot be published.");
    if (publish && count.tooFew) fail(409, "Too few people voted to show the result of a secret vote.");
    await postgresService.query("UPDATE vote_ballots SET results_at = $2 WHERE id = $1", [id, publish ? new Date() : null]);
    await audit(postgresService, actor, publish ? "voting.results" : "voting.results.hide", "vote_ballot", id, `${publish ? "Published" : "Hid"} the results of ${ballot.title}.`);
    if (publish) await tellRoll({ id, institution_id: actor.institutionId }, `Results are out: ${ballot.title}`, "Open Voting to see them.", `vote-result:${id}`);
    return this.results(actor.institutionId, id);
  },

  // ---- Voting ---------------------------------------------------------------------------

  async mine(institutionId: string, userId: string) {
    const { rows } = await postgresService.query(
      `${SELECT} JOIN vote_roll me ON me.ballot_id = b.id AND me.user_id = $2 WHERE b.institution_id = $1 AND (b.status = 'PUBLISHED' OR b.status = 'CANCELLED' AND b.created_at > NOW() - INTERVAL '30 days')
         AND (b.closes_at > NOW() - INTERVAL '120 days') ORDER BY b.closes_at DESC LIMIT 50`, [institutionId, userId]);
    const { rows: voted } = await postgresService.query("SELECT ballot_id FROM vote_roll WHERE user_id = $1 AND has_voted", [userId]);
    const done = new Set(voted.map((row: any) => row.ballot_id));
    return rows.map((row: any) => {
      const ballot = fromRow(row);
      return { id: ballot.id, kind: ballot.kind, title: ballot.title, description: ballot.description, opensAt: ballot.opensAt, closesAt: ballot.closesAt, isSecret: ballot.isSecret, state: ballot.state, statusNote: ballot.statusNote, hasVoted: done.has(row.id), hasResults: Boolean(ballot.resultsAt) && ballot.state === "CLOSED" };
    });
  },

  async paper(institutionId: string, userId: string, id: string) {
    const ballot = (await this.mine(institutionId, userId)).find((item: any) => item.id === id) || fail(404, "This vote was not found.");
    const questions = await questionsOf(postgresService, id);
    const row = ballot.hasResults ? await load(postgresService, institutionId, id) : null;
    return { ...ballot, questions, results: row ? await countOf(row) : null };
  },

  async vote(institutionId: string, userId: string, id: string, body: any) {
    const answers = body?.answers && typeof body.answers === "object" ? body.answers : {};
    const receipt = randomBytes(8).toString("hex").toUpperCase().replace(/(.{4})(?=.)/g, "$1-");
    await inTx(async (tx) => {
      const { rows: [row] } = await tx.query("SELECT b.*, r.has_voted FROM vote_ballots b JOIN vote_roll r ON r.ballot_id = b.id AND r.user_id = $3 WHERE b.institution_id = $1 AND b.id = $2 FOR UPDATE OF r", [institutionId, id, userId]);
      if (!row) fail(404, "You are not on the voter list of this vote.");
      const state = stateOf(row);
      if (state !== "OPEN") fail(409, state === "SOON" ? "Voting has not opened yet." : "Voting has ended.");
      if (row.has_voted) fail(409, "You have already voted.");
      const lines: [string, string | null, number | null, string][] = [];
      for (const [index, question] of (await questionsOf(tx, id)).entries()) {
        const value = answers[question.id];
        if (question.kind === "CHOICE") {
          const chosen: string[] = [...new Set<string>((Array.isArray(value) ? value : value ? [value] : []).map(String))];
          if (chosen.some((item) => !question.options.some((option: any) => option.id === item))) fail(400, "One of the choices is not on this paper.");
          if (chosen.length > question.maxChoices) fail(400, `Choose at most ${question.maxChoices} for “${question.text}”.`);
          if (question.isRequired && !chosen.length) fail(400, `Answer question ${index + 1}.`);
          chosen.forEach((item) => lines.push([question.id, item, null, ""]));
        } else if (question.kind === "RATING") {
          if (value === undefined || value === null || value === "") { if (question.isRequired) fail(400, `Answer question ${index + 1}.`); } else lines.push([question.id, null, whole(value, `Question ${index + 1}`, 1, 5), ""]);
        } else {
          const words = text(value, `Question ${index + 1}`, 2000, question.isRequired);
          if (words) lines.push([question.id, null, null, words]);
        }
      }
      const paperId = randomUUID();
      await tx.query("UPDATE vote_roll SET has_voted = TRUE WHERE ballot_id = $1 AND user_id = $2", [id, userId]);
      await tx.query("INSERT INTO vote_papers (id, ballot_id, receipt_hash, user_id) VALUES ($1, $2, $3, $4)", [paperId, id, createHash("sha256").update(`${id}:${receipt}`).digest("hex"), row.is_secret ? null : userId]);
      for (const [questionId, optionId, rating, words] of lines) await tx.query("INSERT INTO vote_answers (id, paper_id, question_id, option_id, rating, body) VALUES ($1, $2, $3, $4, $5, $6)", [randomUUID(), paperId, questionId, optionId, rating, words]);
    });
    // The receipt is shown once and kept nowhere. It proves that a paper is in the box, not what is on it.
    return { receipt };
  },

  async checkReceipt(institutionId: string, userId: string, id: string, receipt: string) {
    const { rows } = await postgresService.query("SELECT 1 FROM vote_roll r JOIN vote_ballots b ON b.id = r.ballot_id WHERE b.institution_id = $1 AND r.ballot_id = $2 AND r.user_id = $3", [institutionId, id, userId]);
    if (!rows.length) fail(404, "This vote was not found.");
    const clean = receipt.toUpperCase().replace(/[^0-9A-F]/g, "").replace(/(.{4})(?=.)/g, "$1-");
    const { rows: [found] } = await postgresService.query("SELECT 1 FROM vote_papers WHERE ballot_id = $1 AND receipt_hash = $2", [id, createHash("sha256").update(`${id}:${clean}`).digest("hex")]);
    return { inTheBox: Boolean(found) };
  },

  async summary(institutionId: string) {
    const rows = await this.list(institutionId, {});
    const ended = rows.filter((item: any) => item.state === "CLOSED" && item.voters);
    return {
      open: rows.filter((item: any) => item.state === "OPEN").length, soon: rows.filter((item: any) => item.state === "SOON").length, drafts: rows.filter((item: any) => item.state === "DRAFT").length,
      toPublish: ended.filter((item: any) => !item.resultsAt).length, averageTurnout: ended.length ? Math.round((ended.reduce((sum: number, item: any) => sum + item.voted / item.voters, 0) / ended.length) * 1000) / 10 : null, ballots: rows.slice(0, 10),
    };
  },
};
