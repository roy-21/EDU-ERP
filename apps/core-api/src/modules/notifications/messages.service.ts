import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { fail, inTx, oneOf, text } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { registerJob, runTracked } from "../monitoring/recorder";
import { addressesFor, Channel, CHANNELS, deliver, FinalError, isReady, Person } from "./channels.service";

// Module 25. A message is written once and goes to many people over the chosen channels, now, later
// or again and again. Every single delivery is kept with what became of it.

const GROUPS = ["STUDENTS", "GUARDIANS", "TEACHERS", "STAFF"] as const;
const PLACES = ["DEPARTMENT", "PROGRAM", "SECTION"] as const;
export type Audience = { groups?: (typeof GROUPS)[number][]; place?: { kind: (typeof PLACES)[number]; id: string } | null; userIds?: string[] };
const MAX_PEOPLE = 20_000, BATCH = 50, MAX_ATTEMPTS = 3;
const STEP: Record<string, string> = { DAILY: "1 day", WEEKLY: "7 days", MONTHLY: "1 month" };

const PLACE_STUDENT: Record<string, string> = { DEPARTMENT: "AND p.department_id = $2", PROGRAM: "AND st.program_id = $2", SECTION: "AND st.section_id = $2" };
const PLACE_TEACHER: Record<string, string> = {
  DEPARTMENT: "AND t.department_id = $2",
  PROGRAM: "AND EXISTS (SELECT 1 FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id WHERE k.teacher_id = t.id AND s.program_id = $2 AND se.is_current)",
  SECTION: "AND EXISTS (SELECT 1 FROM acad_classes k WHERE k.teacher_id = t.id AND k.section_id = $2)",
};

export const peopleOf = async (institutionId: string, audience: Audience): Promise<Person[]> => {
  const place = audience.place || null, params = place ? [institutionId, place.id] : [institutionId];
  const q = async (sql: string, values: unknown[] = params) => (await postgresService.query(sql, values)).rows;
  const studentWhere = `st.institution_id = $1 AND st.status = 'ACTIVE' ${place ? PLACE_STUDENT[place.kind] : ""}`;
  const rows: any[] = [];
  for (const group of audience.groups || []) {
    if (group === "STUDENTS") rows.push(...await q(`SELECT u.id, st.full_name, COALESCE(u.email, st.email) AS email, COALESCE(u.phone, st.phone) AS phone FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
      LEFT JOIN erp_users u ON u.institution_id = st.institution_id AND u.linked_type = 'STUDENT' AND LOWER(u.linked_id) = LOWER(st.student_no) AND u.status = 'ACTIVE' WHERE ${studentWhere}`));
    if (group === "GUARDIANS") {
      rows.push(...await q(`SELECT DISTINCT u.id, u.full_name, u.email, u.phone FROM acad_students st JOIN acad_programs p ON p.id = st.program_id JOIN erp_guardian_links l ON l.institution_id = st.institution_id AND LOWER(l.student_id) = LOWER(st.student_no) JOIN erp_users u ON u.id = l.guardian_user_id AND u.status = 'ACTIVE' WHERE ${studentWhere}`));
      // A guardian without an account is still reached by the phone or email in the student's record.
      rows.push(...await q(`SELECT NULL AS id, st.guardian_name AS full_name, st.guardian_email AS email, st.guardian_phone AS phone FROM acad_students st JOIN acad_programs p ON p.id = st.program_id WHERE ${studentWhere} AND (st.guardian_phone <> '' OR st.guardian_email <> '')
        AND NOT EXISTS (SELECT 1 FROM erp_guardian_links l WHERE l.institution_id = st.institution_id AND LOWER(l.student_id) = LOWER(st.student_no))`));
    }
    if (group === "TEACHERS") rows.push(...await q(`SELECT u.id, t.full_name, COALESCE(u.email, t.email) AS email, COALESCE(u.phone, t.phone) AS phone FROM acad_teachers t
      LEFT JOIN erp_users u ON u.institution_id = t.institution_id AND u.linked_type = 'TEACHER' AND LOWER(u.linked_id) = LOWER(t.employee_no) AND u.status = 'ACTIVE' WHERE t.institution_id = $1 AND t.status <> 'INACTIVE' ${place ? PLACE_TEACHER[place.kind] : ""}`));
    if (group === "STAFF" && !place) {
      rows.push(...await q("SELECT id, full_name, email, phone FROM erp_users WHERE institution_id = $1 AND status = 'ACTIVE' AND role NOT IN ('STUDENT', 'GUARDIAN', 'TEACHER', 'NOT_SYSTEM_USER')"));
      rows.push(...await q(`SELECT NULL AS id, h.full_name, h.email, h.phone FROM hr_staff h WHERE h.institution_id = $1 AND h.status = 'ACTIVE'
        AND NOT EXISTS (SELECT 1 FROM erp_users u WHERE u.institution_id = $1 AND (LOWER(u.email) = LOWER(h.email) OR (u.linked_type = 'STAFF' AND LOWER(u.linked_id) = LOWER(h.employee_no))))`));
    }
  }
  if (audience.userIds?.length) rows.push(...await q("SELECT id, full_name, email, phone FROM erp_users WHERE institution_id = $1 AND id = ANY($2) AND status = 'ACTIVE'", [institutionId, audience.userIds]));
  // One person once, even a guardian of three children or one written down twice.
  const seen = new Set<string>(), people: Person[] = [];
  for (const row of rows) {
    const key = row.id || `${String(row.email || "").toLowerCase()}|${row.phone || ""}|${row.email || row.phone ? "" : row.full_name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    people.push({ userId: row.id, name: row.full_name || "", email: row.email || "", phone: row.phone || "" });
  }
  return people;
};

const cleanAudience = async (institutionId: string, given: any): Promise<Audience> => {
  const groups = [...new Set((Array.isArray(given?.groups) ? given.groups : []).map((item: unknown) => oneOf(item, "Who", GROUPS)))] as Audience["groups"];
  const userIds = [...new Set((Array.isArray(given?.userIds) ? given.userIds : []).map(String))].slice(0, 500) as string[];
  if (!groups?.length && !userIds.length) fail(400, "Choose who gets the message.");
  let place: Audience["place"] = null;
  if (given?.place?.id) {
    const kind = oneOf(given.place.kind, "Place", PLACES), table = { DEPARTMENT: "acad_departments", PROGRAM: "acad_programs", SECTION: "acad_sections" }[kind];
    if (!(await postgresService.query(`SELECT 1 FROM ${table} WHERE institution_id = $1 AND id = $2`, [institutionId, String(given.place.id)])).rows[0]) fail(400, "That department, program or section does not exist.");
    if (groups?.includes("STAFF")) fail(400, "Staff do not belong to a department, program or section here. Choose the whole institution for them.");
    place = { kind, id: String(given.place.id) };
  }
  return { groups, place, userIds };
};
const cleanChannels = (given: unknown): Channel[] => {
  const channels = CHANNELS.filter((channel) => Array.isArray(given) && given.includes(channel));
  return channels.length ? channels : fail(400, "Choose at least one channel.");
};

const audienceLabel = async (audience: Audience): Promise<string> => {
  const words = (audience.groups || []).map((group) => group[0] + group.slice(1).toLowerCase());
  if (audience.userIds?.length) words.push(`${audience.userIds.length} chosen ${audience.userIds.length === 1 ? "person" : "people"}`);
  let where = "";
  if (audience.place) {
    const sql = { DEPARTMENT: "SELECT name FROM acad_departments WHERE id = $1", PROGRAM: "SELECT name FROM acad_programs WHERE id = $1", SECTION: "SELECT p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')' AS name FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id WHERE s.id = $1" }[audience.place.kind];
    where = ` of ${(await postgresService.query(sql, [audience.place.id])).rows[0]?.name || "a place that is gone"}`;
  }
  return `${words.join(", ")}${where}`.slice(0, 300);
};

const fromRow = (row: any) => ({
  id: row.id, title: row.title, body: row.body, link: row.link, channels: row.channels, audienceLabel: row.audience_label, state: row.state, sendAt: toIso(row.send_at), repeat: row.repeat, repeatUntil: row.repeat_until,
  source: row.source, by: row.created_by, createdAt: toIso(row.created_at), finishedAt: toIso(row.finished_at),
  sent: Number(row.sent || 0), failed: Number(row.failed || 0), skipped: Number(row.skipped || 0), waiting: Number(row.waiting || 0),
});
const SELECT = `SELECT m.*, c.* FROM ntf_messages m LEFT JOIN LATERAL (SELECT COUNT(*) FILTER (WHERE d.status = 'SENT') AS sent, COUNT(*) FILTER (WHERE d.status = 'FAILED') AS failed, COUNT(*) FILTER (WHERE d.status = 'SKIPPED') AS skipped,
  COUNT(*) FILTER (WHERE d.status IN ('PENDING', 'SENDING')) AS waiting FROM ntf_deliveries d WHERE d.message_id = m.id) c ON TRUE`;

export const addMessage = async (db: PoolClient | typeof postgresService, m: { institutionId: string; title: string; body: string; link?: string; channels: Channel[]; audience: Audience; label: string; sendAt?: string | null; repeat?: string; repeatUntil?: string | null; source?: string; by: string }) => {
  const id = newId();
  await db.query(`INSERT INTO ntf_messages (id, institution_id, title, body, link, channels, audience, audience_label, send_at, repeat, repeat_until, source, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, NOW()), $10, $11, $12, $13)`, [id, m.institutionId, m.title, m.body, m.link || "", m.channels, JSON.stringify(m.audience), m.label, m.sendAt || null, m.repeat || "NONE", m.repeatUntil || null, m.source || "PERSON", m.by]);
  return id;
};

// ---- Sending ------------------------------------------------------------------------------

// Messages whose time has come: the list of deliveries is made in one go with the change of state.
const open = async (institutionId: string | null) => {
  const { rows } = await postgresService.query(`SELECT id FROM ntf_messages WHERE state = 'SCHEDULED' AND send_at <= NOW() AND (($1::text IS NULL AND institution_id NOT LIKE 'test-%') OR institution_id = $1) ORDER BY send_at LIMIT 50`, [institutionId]);
  for (const { id } of rows) await inTx(async (tx) => {
    const { rows: [m] } = await tx.query("SELECT * FROM ntf_messages WHERE id = $1 AND state = 'SCHEDULED' AND send_at <= NOW() FOR UPDATE SKIP LOCKED", [id]);
    if (!m) return;
    let target = m.id;
    if (m.repeat !== "NONE") {
      // A repeating message stays; today's copy is what goes out. After a long stop only one copy goes, not all that were missed.
      target = newId();
      await tx.query(`INSERT INTO ntf_messages (id, institution_id, title, body, link, channels, audience, audience_label, send_at, source, created_by, state) SELECT $2::varchar, institution_id, title, body, link, channels, audience, audience_label, send_at, source, created_by, 'SENDING' FROM ntf_messages WHERE id = $1`, [m.id, target]);
      const { rows: [next] } = await tx.query(`SELECT MIN(at) AS at FROM generate_series($1::timestamptz + $2::interval, GREATEST(NOW(), $1::timestamptz) + $2::interval * 2, $2::interval) AS at WHERE at > NOW()`, [m.send_at, STEP[m.repeat]]);
      const over = !next.at || (m.repeat_until && new Date(next.at).getTime() >= Date.parse(`${m.repeat_until}T00:00:00+06:00`) + 86_400_000);
      await tx.query(`UPDATE ntf_messages SET send_at = COALESCE($2, send_at), state = $3, finished_at = CASE WHEN $3::varchar = 'DONE' THEN NOW() END WHERE id = $1`, [m.id, over ? null : next.at, over ? "DONE" : "SCHEDULED"]);
    } else await tx.query("UPDATE ntf_messages SET state = 'SENDING' WHERE id = $1", [m.id]);
    const people = (await peopleOf(m.institution_id, m.audience)).slice(0, MAX_PEOPLE), list: any[] = [];
    for (const channel of m.channels as Channel[]) {
      const ready = await isReady(m.institution_id, channel);
      for (const { person, address, problem } of await addressesFor(m.institution_id, channel, people)) {
        const why = problem || (ready ? "" : "This channel is not set up.");
        list.push({ id: newId(), user_id: person.userId, name: person.name.slice(0, 150), channel, address, status: why ? "SKIPPED" : "PENDING", note: why });
      }
    }
    for (let at = 0; at < list.length; at += 1000) await tx.query(`INSERT INTO ntf_deliveries (id, message_id, institution_id, user_id, name, channel, address, status, note)
      SELECT x.id, $2, $3, x.user_id, x.name, x.channel, x.address, x.status, x.note FROM jsonb_to_recordset($1::jsonb) AS x(id text, user_id text, name text, channel text, address text, status text, note text)`, [JSON.stringify(list.slice(at, at + 1000)), target, m.institution_id]);
  });
};

const step = async (institutionId: string | null): Promise<number> => {
  const mine = "(($1::text IS NULL AND d.institution_id NOT LIKE 'test-%') OR d.institution_id = $1)";
  // Cut off in the middle: it may have arrived, so it is not sent a second time.
  await postgresService.query(`UPDATE ntf_deliveries d SET status = 'FAILED', note = 'The server stopped while sending. It may have arrived.' WHERE d.status = 'SENDING' AND d.due_at < NOW() - INTERVAL '10 minutes' AND ${mine}`, [institutionId]);
  const { rows } = await postgresService.query(
    `UPDATE ntf_deliveries t SET status = 'SENDING', attempts = t.attempts + 1, due_at = NOW() FROM ntf_messages m, erp_tenants o
     WHERE t.id IN (SELECT d.id FROM ntf_deliveries d WHERE d.status = 'PENDING' AND d.due_at <= NOW() AND ${mine} ORDER BY d.due_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) AND m.id = t.message_id AND o.id = t.institution_id
     RETURNING t.id, t.institution_id, t.user_id, t.channel, t.address, t.attempts, m.id AS message_id, m.title, m.body, m.link, o.name AS brand`, [institutionId]);
  // A few at a time: gateways refuse a flood.
  for (let at = 0; at < rows.length; at += 5) await Promise.all(rows.slice(at, at + 5).map(async (row: any) => {
    let status = "SENT", note = "", again = false;
    try {
      await deliver(row.institution_id, row.channel, row.address, { userId: row.user_id }, { id: row.message_id, title: row.title, body: row.body, link: row.link, brand: row.brand || "CERIMS" });
    } catch (err: any) {
      again = !(err instanceof FinalError) && row.attempts < MAX_ATTEMPTS;
      status = again ? "PENDING" : "FAILED";
      note = String(err?.message || "Sending failed.").slice(0, 300);
    }
    await postgresService.query(`UPDATE ntf_deliveries SET status = $2::varchar, note = $3, sent_at = CASE WHEN $2::varchar = 'SENT' THEN NOW() END, due_at = NOW() + make_interval(mins => $4) WHERE id = $1`, [row.id, status, note, again ? row.attempts * 5 : 0]);
  }));
  await postgresService.query(`UPDATE ntf_messages d SET state = 'DONE', finished_at = NOW() WHERE d.state = 'SENDING' AND ${mine} AND NOT EXISTS (SELECT 1 FROM ntf_deliveries x WHERE x.message_id = d.id AND x.status IN ('PENDING', 'SENDING'))`, [institutionId]);
  return rows.length;
};

export const sendMessages = async (institutionId: string | null = null): Promise<number> => {
  await open(institutionId);
  let sent = 0;
  for (let round = 0; round < 20; round += 1) {
    const count = await step(institutionId);
    sent += count;
    if (count < BATCH) break;
  }
  return sent;
};
// Right after someone presses Send, without making them wait for it.
export const sendSoon = (institutionId: string) => void sendMessages(institutionId).catch((err: any) => console.error("[Messages]", err?.message));

export const startMessageScheduler = () => {
  registerJob("messages", "Notification Center: messages and scheduled messages", 30);
  const tick = async () => {
    if (!postgresService.isLive()) return;
    await runTracked("messages", () => sendMessages()).catch((err: any) => console.error("[Messages]", err?.message));
  };
  setTimeout(tick, 12_000).unref();
  setInterval(tick, 30_000).unref();
};

// ---- The pages ----------------------------------------------------------------------------

export const messagesService = {
  // How many people each channel would reach, before anything is sent.
  async preview(institutionId: string, body: any) {
    const audience = await cleanAudience(institutionId, body?.audience), people = await peopleOf(institutionId, audience);
    const channels = await Promise.all(CHANNELS.map(async (channel) => {
      const list = await addressesFor(institutionId, channel, people);
      return { channel, isReady: await isReady(institutionId, channel), reached: new Set(list.filter((item) => !item.problem).map((item) => item.person)).size };
    }));
    return { people: people.length, label: await audienceLabel(audience), channels };
  },
  async create(actor: Actor, body: any) {
    const title = text(body?.title, "Title", 150, true), words = text(body?.body, "Message", 4000, true), link = text(body?.link, "Page", 300);
    if (link && !/^\/(?!\/)[\w\-./?=&%]*$/.test(link)) fail(400, "The page must be inside this system, such as /portal.");
    const channels = cleanChannels(body?.channels), audience = await cleanAudience(actor.institutionId, body?.audience);
    for (const channel of channels) if (!(await isReady(actor.institutionId, channel))) fail(409, `${channel === "EMAIL" ? "Email" : channel === "SMS" ? "SMS" : channel === "TELEGRAM" ? "Telegram" : "WhatsApp"} is not set up, so nothing can be sent that way.`);
    const people = await peopleOf(actor.institutionId, audience);
    if (!people.length) fail(400, "Nobody belongs to this choice.");
    if (people.length > MAX_PEOPLE) fail(400, `One message may go to at most ${MAX_PEOPLE} people.`);
    const repeat = oneOf(body?.repeat, "Repeat", ["NONE", "DAILY", "WEEKLY", "MONTHLY"] as const, "NONE");
    let sendAt: string | null = null;
    if (body?.sendAt) {
      const at = Date.parse(String(body.sendAt));
      if (Number.isNaN(at) || at < Date.now() - 60_000 || at > Date.now() + 366 * 86_400_000) fail(400, "Choose a time from now to one year ahead.");
      sendAt = new Date(at).toISOString();
    }
    const until = body?.repeatUntil ? String(body.repeatUntil) : null;
    if (repeat !== "NONE" && (!until || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Date.parse(until) < Date.parse((sendAt || new Date().toISOString()).slice(0, 10)) || Date.parse(until) > Date.now() + 366 * 86_400_000)) fail(400, "Choose the last day of the repeating message, within one year.");
    const label = await audienceLabel(audience);
    const id = await addMessage(postgresService, { institutionId: actor.institutionId, title, body: words, link, channels, audience, label, sendAt, repeat, repeatUntil: repeat === "NONE" ? null : until, by: actor.email });
    await audit(postgresService, actor, "notify.send", "notify", id, `${sendAt ? "Planned" : "Sent"} the message "${title}" to ${label} by ${channels.join(", ")}.`);
    sendSoon(actor.institutionId);
    return this.get(actor.institutionId, id);
  },
  async list(institutionId: string, filters: { state?: string; channel?: string; source?: string }) {
    const { rows } = await postgresService.query(`${SELECT} WHERE m.institution_id = $1 AND ($2 = '' OR m.state = $2) AND ($3 = '' OR $3 = ANY(m.channels)) AND m.source = $4 ORDER BY m.created_at DESC LIMIT 200`,
      [institutionId, filters.state || "", filters.channel || "", filters.source === "ALERT" ? "ALERT" : "PERSON"]);
    return rows.map(fromRow);
  },
  async get(institutionId: string, id: string) {
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE m.institution_id = $1 AND m.id = $2`, [institutionId, id]);
    if (!row) return fail(404, "Message not found.");
    const { rows } = await postgresService.query("SELECT name, channel, status, note, attempts, sent_at FROM ntf_deliveries WHERE message_id = $1 ORDER BY CASE status WHEN 'FAILED' THEN 0 WHEN 'PENDING' THEN 1 WHEN 'SENDING' THEN 1 WHEN 'SKIPPED' THEN 2 ELSE 3 END, name LIMIT 1000", [id]);
    return { ...fromRow(row), deliveries: rows.map((item: any) => ({ name: item.name, channel: item.channel, status: item.status, note: item.note, sentAt: toIso(item.sent_at) })) };
  },
  async cancel(actor: Actor, id: string) {
    const { rows: [row] } = await postgresService.query("UPDATE ntf_messages SET state = 'CANCELLED', finished_at = NOW() WHERE institution_id = $1 AND id = $2 AND state IN ('SCHEDULED', 'SENDING') RETURNING title", [actor.institutionId, id]);
    if (!row) fail(409, "This message has already gone, or was stopped.");
    await postgresService.query("UPDATE ntf_deliveries SET status = 'SKIPPED', note = 'Stopped before it went.' WHERE message_id = $1 AND status = 'PENDING'", [id]);
    await audit(postgresService, actor, "notify.cancel", "notify", id, `Stopped the message "${row.title}".`);
    return this.get(actor.institutionId, id);
  },
  async retry(actor: Actor, id: string) {
    const message = await this.get(actor.institutionId, id);
    if (message.state !== "DONE" || !message.failed) fail(409, "Nothing to send again.");
    await postgresService.query("UPDATE ntf_deliveries SET status = 'PENDING', attempts = 0, due_at = NOW() WHERE message_id = $1 AND status = 'FAILED'", [id]);
    await postgresService.query("UPDATE ntf_messages SET state = 'SENDING', finished_at = NULL WHERE id = $1", [id]);
    await audit(postgresService, actor, "notify.retry", "notify", id, `Sent "${message.title}" again to ${message.failed} that failed.`);
    sendSoon(actor.institutionId);
    return this.get(actor.institutionId, id);
  },
  async test(actor: Actor, channel: string) {
    const way = oneOf(channel, "Channel", CHANNELS);
    if (!(await isReady(actor.institutionId, way))) fail(409, "This channel is not set up.");
    const [person] = await peopleOf(actor.institutionId, { userIds: [actor.userId] });
    const [to] = person ? await addressesFor(actor.institutionId, way, [person]) : [];
    if (!to || to.problem) fail(409, `A test goes to yourself. ${to?.problem ? `Your account: ${to.problem}` : "Your account was not found."}`);
    const { rows: [tenant] } = await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [actor.institutionId]);
    try { await deliver(actor.institutionId, way, to.address, { userId: actor.userId }, { id: newId(), title: "Test message", body: "This channel works.", link: "", brand: tenant?.name || "CERIMS" }); } catch (err: any) { fail(502, String(err.message)); }
    return { ok: true };
  },
};
