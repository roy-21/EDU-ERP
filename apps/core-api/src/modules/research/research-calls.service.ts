import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { audit } from "../identity/identity.service";
import { date, email, fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { OWNER_OPEN, Researcher, mustUse } from "./research.service";

// Calls for collaborators: a student or teacher who may post research says what they are working on
// and who they need. Readers answer in the comments, say "I want to join" with a short note, or write
// to the poster by email or WhatsApp. The poster chooses which contacts to show; they are shown to
// signed-in readers who may see the call, never on a public page.
//
// Who sees a call follows the papers: an INTERNAL call stays in the poster's institution, a PUBLIC
// call reaches readers (research.read) of every institution on the platform. Posting a call needs
// research.create; a POST block stops posting, commenting and joining; a READ block stops reading
// others' calls. The poster's institution's research coordinators hide or delete calls and comments.

const KIND: Record<string, string> = { STUDENT: "Student", TEACHER: "Teacher", STAFF: "Staff" };
const n = (value: unknown) => Number(value ?? 0);

const mustPostCall = (r: Researcher) => {
  mustUse(r);
  const block = r.blocks.find((b) => b.scope === "POST");
  if (block) fail(403, `You are blocked from posting in the research module: ${block.reason}`);
  if (!r.canPost) fail(403, "You may not post in the research module. Ask the institution for permission.");
};
const mayContribute = (r: Researcher) => {
  const block = r.blocks.find((b) => b.scope === "POST");
  if (block) fail(403, `You are blocked from posting in the research module: ${block.reason}`);
};
const moderates = (r: Researcher, call: any) => r.canManagePapers && call.institution_id === r.institutionId;
const cannotRead = (r: Researcher) =>
  fail(403, r.blocks.some((b) => b.scope === "READ") ? "You are blocked from reading others' research posts." : "You may not read others' research posts.");

// A WhatsApp number as digits with the country code. Bangladeshi numbers may be written the local way
// (01712345678); others need their country code.
export const whatsappOf = (value: unknown) => {
  const raw = text(value, "WhatsApp number", 30);
  if (!raw) return "";
  let digits = raw.replace(/[\s().-]/g, "").replace(/^\+/, "").replace(/^00/, "");
  if (!/^\d+$/.test(digits)) fail(400, "The WhatsApp number may have digits only, like 01712345678 or +8801712345678.");
  if (/^01\d{9}$/.test(digits)) digits = `88${digits}`;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) fail(400, "Write the WhatsApp number like 01712345678, or with the country code like +8801712345678.");
  return digits;
};

// $1: the caller, $2: today in Dhaka.
const CALLS = `SELECT c.*, tn.name AS institution,
    (SELECT COUNT(*) FROM research_call_interests i WHERE i.call_id = c.id) AS interest_count,
    (SELECT COUNT(*) FROM research_call_interests i WHERE i.call_id = c.id AND i.status = 'ACCEPTED') AS accepted_count,
    (SELECT COUNT(*) FROM research_call_comments m WHERE m.call_id = c.id AND m.status = 'VISIBLE') AS comment_count,
    (SELECT i.status FROM research_call_interests i WHERE i.call_id = c.id AND i.user_id = $1) AS my_interest,
    (SELECT i.note FROM research_call_interests i WHERE i.call_id = c.id AND i.user_id = $1) AS my_note,
    (c.status = 'OPEN' AND (c.closes_on IS NULL OR c.closes_on >= $2::date)) AS is_open
  FROM research_calls c JOIN erp_tenants tn ON tn.id = c.institution_id`;
const OPEN_SQL = "(c.status = 'OPEN' AND (c.closes_on IS NULL OR c.closes_on >= $2::date))";

const callFromRow = (row: any, r: Researcher) => {
  const mine = row.user_id === r.userId;
  const home = row.institution_id === r.institutionId;
  const manager = home && r.canManagePapers;
  const expired = row.status === "OPEN" && !row.is_open;
  return {
    id: row.id,
    topic: row.topic,
    details: row.details,
    field: row.field,
    keywords: row.keywords,
    lookingFor: row.looking_for,
    spots: row.spots === null ? null : Number(row.spots),
    closesOn: row.closes_on,
    visibility: row.visibility,
    // OPEN, CLOSED (by the poster) or EXPIRED (the closing date passed).
    status: expired ? "EXPIRED" : row.status,
    open: Boolean(row.is_open),
    poster: { name: row.user_name, kind: row.user_kind, kindName: KIND[row.user_kind] || "Member", institution: row.institution },
    fromMyInstitution: home,
    mine,
    contact: { email: row.contact_email || null, whatsapp: row.contact_whatsapp || null },
    interested: n(row.interest_count),
    accepted: n(row.accepted_count),
    comments: n(row.comment_count),
    myInterest: row.my_interest ? { status: row.my_interest, note: row.my_note } : null,
    blocked: row.blocked,
    blockReason: mine || manager ? row.block_reason : undefined,
    blockedBy: manager ? row.blocked_by : undefined,
    views: n(row.views),
    canManage: manager && !mine,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
};

// The call, if this person may see it.
const resolveCall = async (r: Researcher, id: string) => {
  const row = (await postgresService.query(`${CALLS} WHERE c.id = $3`, [r.userId, todayBd(), String(id).slice(0, 64)])).rows[0];
  if (!row) fail(404, "Post not found.");
  if (row.user_id === r.userId) return row;
  if (row.institution_id === r.institutionId) {
    if (!r.canRead || (row.blocked && !r.canManagePapers)) fail(404, "Post not found.");
    return row;
  }
  const open = r.canRead && row.visibility === "PUBLIC" && !row.blocked
    && (await postgresService.query(`SELECT 1 FROM erp_tenants tn WHERE tn.id = $1 AND ${OWNER_OPEN}`, [row.institution_id])).rows[0];
  if (!open) fail(404, "Post not found.");
  return row;
};

const ownCall = async (db: any, r: Researcher, id: string) => {
  const row = (await db.query("SELECT * FROM research_calls WHERE institution_id = $1 AND id = $2 FOR UPDATE", [r.institutionId, String(id).slice(0, 64)])).rows[0];
  if (!row || row.user_id !== r.userId) fail(404, "Post not found.");
  return row;
};

const callInput = (body: any, existing: any | null) => {
  const has = (key: string) => body?.[key] !== undefined || !existing;
  const str = (key: string, column: string, label: string, max: number, required = false) => (has(key) ? text(body?.[key], label, max, required) : existing[column]);
  const closesOn = has("closesOn") ? date(body?.closesOn || null, "Last date") : existing.closes_on;
  if (closesOn && has("closesOn") && closesOn !== existing?.closes_on && closesOn < todayBd()) fail(400, "The last date cannot be in the past.");
  const spots = has("spots") ? (body?.spots === null || body?.spots === "" || body?.spots === undefined ? null : whole(body.spots, "People wanted", 1, 50)) : existing.spots;
  return {
    topic: str("topic", "topic", "Topic", 300, true),
    details: has("details") ? text(body?.details, "Details", 10000, true) : existing.details,
    field: str("field", "field", "Field / subject", 150),
    keywords: str("keywords", "keywords", "Keywords", 500),
    lookingFor: str("lookingFor", "looking_for", "Who you need", 1000),
    spots,
    closesOn,
    visibility: has("visibility") ? oneOf(body?.visibility, "Who can see it", ["INTERNAL", "PUBLIC"] as const, "INTERNAL") : existing.visibility,
    contactEmail: has("contactEmail") ? email(body?.contactEmail, "Contact email") || "" : existing.contact_email,
    contactWhatsapp: has("contactWhatsapp") ? whatsappOf(body?.contactWhatsapp) : existing.contact_whatsapp,
  };
};

export const callsService = {
  // Calls this person may see. scope: HERE (own institution), OTHERS (other institutions' public
  // calls), MINE, JOINED (calls they said they want to join). status: OPEN, CLOSED (closed or past
  // their date), HIDDEN (for coordinators).
  async list(r: Researcher, filters: { scope?: string; status?: string; search?: string; field?: string; sort?: string } = {}) {
    mustUse(r);
    const scope = ["HERE", "OTHERS", "MINE", "JOINED"].includes(filters.scope || "") ? filters.scope! : "";
    if (scope !== "MINE" && !r.canRead) cannotRead(r);
    const search = (filters.search || "").trim().slice(0, 200);
    const order = filters.sort === "CLOSING" ? "c.closes_on ASC NULLS LAST, c.created_at DESC" : filters.sort === "POPULAR" ? "interest_count DESC, comment_count DESC, c.created_at DESC"
      : search ? "ts_rank(c.search, websearch_to_tsquery('simple', $6)) DESC" : "c.created_at DESC";
    const { rows } = await postgresService.query(
      `SELECT * FROM (${CALLS}
       WHERE ((c.institution_id = $3 AND (c.user_id = $1 OR ($4::boolean AND (NOT c.blocked OR $5::boolean))))
          OR ($4::boolean AND c.institution_id <> $3 AND c.visibility = 'PUBLIC' AND NOT c.blocked AND ${OWNER_OPEN}))
         AND ($6 = '' OR c.search @@ websearch_to_tsquery('simple', $6) OR c.topic ILIKE '%' || $6 || '%' OR c.user_name ILIKE '%' || $6 || '%')
         AND ($7 = '' OR c.field ILIKE $7)
         AND ($8 = '' OR ($8 = 'HERE' AND c.institution_id = $3) OR ($8 = 'OTHERS' AND c.institution_id <> $3) OR ($8 = 'MINE' AND c.user_id = $1)
              OR ($8 = 'JOINED' AND EXISTS (SELECT 1 FROM research_call_interests i WHERE i.call_id = c.id AND i.user_id = $1)))
         AND ($9 = '' OR ($9 = 'OPEN' AND ${OPEN_SQL} AND NOT c.blocked) OR ($9 = 'CLOSED' AND NOT ${OPEN_SQL}) OR ($9 = 'HIDDEN' AND c.blocked))) c
       ORDER BY ${order} LIMIT 300`,
      [r.userId, todayBd(), r.institutionId, r.canRead, r.canManagePapers, search, filters.field || "", scope, filters.status || ""]);
    return rows.map((row: any) => callFromRow(row, r));
  },

  // One call. Each opening by someone other than the poster is counted.
  async get(r: Researcher, id: string, count = false) {
    mustUse(r);
    const row = await resolveCall(r, id);
    if (count && row.user_id !== r.userId) {
      await postgresService.query("UPDATE research_calls SET views = views + 1 WHERE id = $1", [row.id]);
      row.views = n(row.views) + 1;
    }
    return callFromRow(row, r);
  },

  async create(r: Researcher, body: any) {
    mustPostCall(r);
    const data = callInput(body, null);
    const id = newId();
    await inTx(async (tx) => {
      await tx.query(
        `INSERT INTO research_calls (id, institution_id, user_id, user_name, user_kind, topic, details, field, keywords, looking_for, spots, closes_on, visibility,
           contact_email, contact_whatsapp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [id, r.institutionId, r.userId, r.name, r.kind, data.topic, data.details, data.field, data.keywords, data.lookingFor, data.spots, data.closesOn,
          data.visibility, data.contactEmail, data.contactWhatsapp]);
      await audit(tx, r.actor, "research.call.post", "research_call", id, `Asked for collaborators: "${data.topic}".`);
    });
    return this.get(r, id);
  },

  async update(r: Researcher, id: string, body: any) {
    mustPostCall(r);
    await inTx(async (tx) => {
      const row = await ownCall(tx, r, id);
      const data = callInput(body, row);
      await tx.query(
        `UPDATE research_calls SET topic = $2, details = $3, field = $4, keywords = $5, looking_for = $6, spots = $7, closes_on = $8, visibility = $9,
           contact_email = $10, contact_whatsapp = $11, updated_at = NOW() WHERE id = $1`,
        [row.id, data.topic, data.details, data.field, data.keywords, data.lookingFor, data.spots, data.closesOn, data.visibility, data.contactEmail, data.contactWhatsapp]);
      await audit(tx, r.actor, "research.call.update", "research_call", row.id, `Edited the call "${data.topic}".`);
    });
    return this.get(r, id);
  },

  // The poster closes the call (the team is found) or opens it again.
  async setStatus(r: Researcher, id: string, value: unknown) {
    mustUse(r);
    const status = oneOf(value, "Status", ["OPEN", "CLOSED"] as const);
    await inTx(async (tx) => {
      const row = await ownCall(tx, r, id);
      if (status === "OPEN" && row.closes_on && row.closes_on < todayBd()) fail(409, "The last date has passed. Change it first.");
      await tx.query("UPDATE research_calls SET status = $2::text, closed_at = CASE WHEN $2::text = 'CLOSED' THEN NOW() END, updated_at = NOW() WHERE id = $1", [row.id, status]);
      await audit(tx, r.actor, `research.call.${status === "OPEN" ? "reopen" : "close"}`, "research_call", row.id, `${status === "OPEN" ? "Opened" : "Closed"} the call "${row.topic}".`);
    });
    return this.get(r, id);
  },

  // The poster deletes their own call; the institution's coordinators delete any of its calls, with a reason.
  async remove(r: Researcher, id: string, body: any) {
    mustUse(r);
    await inTx(async (tx) => {
      const row = (await tx.query("SELECT * FROM research_calls WHERE institution_id = $1 AND id = $2 FOR UPDATE", [r.institutionId, String(id).slice(0, 64)])).rows[0];
      const own = row?.user_id === r.userId;
      if (!row || (!own && !r.canManagePapers)) fail(404, "Post not found.");
      const reason = own ? text(body?.reason, "Reason", 500) : text(body?.reason, "Reason", 500, true);
      await tx.query("DELETE FROM research_calls WHERE id = $1", [row.id]);
      await audit(tx, r.actor, "research.call.delete", "research_call", row.id,
        own ? `Deleted own call "${row.topic}".` : `Deleted the call "${row.topic}" by ${row.user_name}: ${reason}`);
    });
    return { id };
  },

  // Hide a call from everyone but its poster and the coordinators, with a reason the poster sees.
  async block(r: Researcher, id: string, body: any, blocked: boolean) {
    if (!r.canManagePapers) fail(403, "Only people who run the research module can hide posts.");
    const reason = blocked ? text(body?.reason, "Reason", 500, true) : "";
    await inTx(async (tx) => {
      const row = (await tx.query("SELECT * FROM research_calls WHERE institution_id = $1 AND id = $2 FOR UPDATE", [r.institutionId, String(id).slice(0, 64)])).rows[0];
      if (!row) fail(404, "Post not found.");
      if (row.blocked === blocked) fail(409, blocked ? "This post is already hidden." : "This post is not hidden.");
      await tx.query("UPDATE research_calls SET blocked = $2, block_reason = $3, blocked_by = $4, blocked_at = CASE WHEN $2 THEN NOW() END, updated_at = NOW() WHERE id = $1",
        [row.id, blocked, reason, blocked ? r.actor.email : ""]);
      await audit(tx, r.actor, `research.call.${blocked ? "block" : "unblock"}`, "research_call", row.id,
        blocked ? `Hid the call "${row.topic}" by ${row.user_name}: ${reason}` : `Showed the call "${row.topic}" again.`);
    });
    return this.get(r, id);
  },

  // ---- "I want to join" ------------------------------------------------------------------------

  async join(r: Researcher, id: string, body: any) {
    mustUse(r);
    mayContribute(r);
    const call = await resolveCall(r, id);
    if (call.user_id === r.userId) fail(409, "This is your own post.");
    if (call.blocked) fail(409, "This post is hidden.");
    const note = text(body?.note, "Note", 1000);
    const existing = call.my_interest;
    if (!existing && !call.is_open) fail(409, "This call is closed.");
    await postgresService.query(
      `INSERT INTO research_call_interests (call_id, user_id, user_name, user_kind, user_institution_id, note) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (call_id, user_id) DO UPDATE SET note = $6`, [call.id, r.userId, r.name, r.kind, r.institutionId, note]);
    return this.get(r, call.id);
  },

  async leave(r: Researcher, id: string) {
    mustUse(r);
    const call = await resolveCall(r, id);
    const { rowCount } = await postgresService.query("DELETE FROM research_call_interests WHERE call_id = $1 AND user_id = $2", [call.id, r.userId]);
    if (!rowCount) fail(404, "You have not asked to join this.");
    return this.get(r, call.id);
  },

  // Who wants to join, for the poster (and the institution's coordinators).
  async interests(r: Researcher, id: string) {
    mustUse(r);
    const call = await resolveCall(r, id);
    if (call.user_id !== r.userId && !moderates(r, call)) fail(403, "Only the poster sees who wants to join.");
    const { rows } = await postgresService.query(
      `SELECT i.*, tn.name AS institution FROM research_call_interests i JOIN erp_tenants tn ON tn.id = i.user_institution_id
       WHERE i.call_id = $1 ORDER BY CASE i.status WHEN 'ACCEPTED' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, i.created_at`, [call.id]);
    return rows.map((row: any) => ({
      userId: row.user_id, name: row.user_name, kind: row.user_kind, kindName: KIND[row.user_kind] || "Member", institution: row.institution,
      fromMyInstitution: row.user_institution_id === r.institutionId, note: row.note, status: row.status,
      createdAt: toIso(row.created_at), decidedAt: toIso(row.decided_at),
    }));
  },

  // The poster takes someone into the team (ACCEPTED), turns them down (DECLINED), or undecides.
  async decide(r: Researcher, id: string, userId: string, value: unknown) {
    mustUse(r);
    const status = oneOf(value, "Decision", ["ACCEPTED", "DECLINED", "PENDING"] as const);
    await inTx(async (tx) => {
      const call = await ownCall(tx, r, id);
      const person = (await tx.query("SELECT * FROM research_call_interests WHERE call_id = $1 AND user_id = $2 FOR UPDATE", [call.id, String(userId)])).rows[0];
      if (!person) fail(404, "That person has not asked to join.");
      if (status === "ACCEPTED" && person.status !== "ACCEPTED" && call.spots) {
        const taken = n((await tx.query("SELECT COUNT(*) AS c FROM research_call_interests WHERE call_id = $1 AND status = 'ACCEPTED'", [call.id])).rows[0].c);
        if (taken >= call.spots) fail(409, `All ${call.spots} places are taken. Raise the number of people wanted to take more.`);
      }
      await tx.query("UPDATE research_call_interests SET status = $3::text, decided_at = CASE WHEN $3::text = 'PENDING' THEN NULL ELSE NOW() END WHERE call_id = $1 AND user_id = $2",
        [call.id, person.user_id, status]);
    });
    return this.interests(r, id);
  },

  // ---- Comments --------------------------------------------------------------------------------

  async comments(r: Researcher, id: string) {
    mustUse(r);
    const call = await resolveCall(r, id);
    const manager = moderates(r, call);
    const { rows } = await postgresService.query(
      `SELECT m.*, tn.name AS institution FROM research_call_comments m JOIN erp_tenants tn ON tn.id = m.user_institution_id
       WHERE m.call_id = $1 AND (m.status = 'VISIBLE' OR m.user_id = $2 OR $3::boolean) ORDER BY m.created_at LIMIT 1000`, [call.id, r.userId, manager]);
    const all = rows.map((row: any) => {
      const mine = row.user_id === r.userId;
      return {
        id: row.id, parentId: row.parent_id, body: row.body, status: row.status,
        author: { name: row.user_name, kind: KIND[row.user_kind] || "Reader", institution: row.institution, isPaperAuthor: row.user_id === call.user_id },
        hiddenReason: mine || manager ? row.hidden_reason : undefined,
        mine, canEdit: mine, canDelete: mine || call.user_id === r.userId || manager, canHide: manager && !mine,
        createdAt: toIso(row.created_at), editedAt: toIso(row.edited_at),
      };
    });
    return {
      canComment: !call.blocked && !r.blocks.some((b) => b.scope === "POST"),
      comments: all.filter((c: any) => !c.parentId).map((c: any) => ({ ...c, replies: all.filter((reply: any) => reply.parentId === c.id) })),
    };
  },

  async addComment(r: Researcher, id: string, body: any) {
    mustUse(r);
    mayContribute(r);
    const call = await resolveCall(r, id);
    if (call.blocked) fail(409, "This post is hidden.");
    const words = text(body?.body, "Comment", 2000, true);
    let parentId: string | null = null;
    if (body?.parentId) {
      const parent = (await postgresService.query("SELECT id, parent_id FROM research_call_comments WHERE id = $1 AND call_id = $2 AND status = 'VISIBLE'", [String(body.parentId), call.id])).rows[0];
      if (!parent) fail(404, "The comment you reply to is gone.");
      parentId = parent.parent_id || parent.id;
    }
    await postgresService.query(
      "INSERT INTO research_call_comments (id, call_id, parent_id, user_id, user_name, user_kind, user_institution_id, body) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [newId(), call.id, parentId, r.userId, r.name, r.kind, r.institutionId, words]);
    return this.comments(r, call.id);
  },

  async editComment(r: Researcher, commentId: string, body: any) {
    mustUse(r);
    mayContribute(r);
    const { row, call } = await loadComment(r, commentId);
    if (row.user_id !== r.userId) fail(403, "Only the writer can edit a comment.");
    await postgresService.query("UPDATE research_call_comments SET body = $2, edited_at = NOW() WHERE id = $1", [row.id, text(body?.body, "Comment", 2000, true)]);
    return this.comments(r, call.id);
  },

  // The writer, the poster, or the call's institution's coordinators.
  async removeComment(r: Researcher, commentId: string) {
    mustUse(r);
    const { row, call } = await loadComment(r, commentId);
    const writer = row.user_id === r.userId;
    if (!writer && call.user_id !== r.userId && !moderates(r, call)) fail(403, "You cannot delete this comment.");
    await postgresService.query("DELETE FROM research_call_comments WHERE id = $1", [row.id]);
    if (!writer) {
      await audit(postgresService, r.actor, "research.call_comment.delete", "research_call_comment", row.id,
        `Deleted a comment by ${row.user_name} on the call "${call.topic}": ${String(row.body).slice(0, 200)}`);
    }
    return this.comments(r, call.id);
  },

  async hideComment(r: Researcher, commentId: string, body: any, hidden: boolean) {
    mustUse(r);
    const { row, call } = await loadComment(r, commentId);
    if (!moderates(r, call)) fail(403, "Only the post's institution's research coordinators can hide comments.");
    const reason = hidden ? text(body?.reason, "Reason", 500, true) : "";
    await postgresService.query("UPDATE research_call_comments SET status = $2, hidden_reason = $3, hidden_by = $4 WHERE id = $1",
      [row.id, hidden ? "HIDDEN" : "VISIBLE", reason, hidden ? r.actor.email : ""]);
    await audit(postgresService, r.actor, `research.call_comment.${hidden ? "hide" : "show"}`, "research_call_comment", row.id,
      hidden ? `Hid a comment by ${row.user_name} on the call "${call.topic}": ${reason}` : `Showed a comment by ${row.user_name} again.`);
    return this.comments(r, call.id);
  },
};

const loadComment = async (r: Researcher, commentId: string) => {
  const row = (await postgresService.query("SELECT * FROM research_call_comments WHERE id = $1", [String(commentId).slice(0, 64)])).rows[0];
  if (!row) fail(404, "Comment not found.");
  const call = await resolveCall(r, row.call_id);
  if (row.status === "HIDDEN" && row.user_id !== r.userId && !moderates(r, call)) fail(404, "Comment not found.");
  return { row, call };
};
