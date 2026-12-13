import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { nextNumber } from "../hostel/hostel-billing.service";
import { fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";
import { entitledModules, usersWithPermission } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";
import { HANDLE as HANDLE_CASES, VIEW as VIEW_CASES } from "../complaints/complaints.service";
import { realtime } from "../../realtime/realtime";

// Call-back requests (module "voice-ai"). The phone assistant cannot transfer a call or reach a
// person, so when a caller asks for someone it leaves a request here and the office rings back.
// A request is PENDING until somebody reached the caller (DONE) or it cannot or need not be done
// (CANCELLED, with a reason). Every try is kept with who made it; a closed request can be reopened.

export const MANAGE_CALLBACKS = "voice-ai.manage_callbacks";

const STATUSES = ["PENDING", "DONE", "CANCELLED"] as const;
const ACTIONS = ["NO_ANSWER", "DONE", "CANCELLED", "REOPENED"] as const;
const LIST_LIMIT = 200;

type Staff = { institutionId: string; userId: string; name: string; permissions: string[] };

// One form per number, so "+880 1711-223344" and "01711223344" are the same caller.
const phoneOf = (value: unknown): string => {
  const given = text(value, "Caller phone", 40).replace(/[\s()-]/g, "");
  if (!/^\+?\d{6,15}$/.test(given)) fail(400, "A phone number to call back is required.");
  return given.replace(/^(?:\+?88)(?=01\d{9}$)/, "");
};

const addEvent = (tx: PoolClient, callbackId: string, e: { kind: string; userId?: string | null; name: string; note?: string; callSessionId?: string }) =>
  tx.query(
    `INSERT INTO voice_callback_events (id, callback_id, kind, user_id, user_name, note, call_session_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())`,
    [newId(), callbackId, e.kind, e.userId || null, e.name.slice(0, 255), e.note || "", e.callSessionId || ""]);

const callbackOut = (row: any) => ({
  id: row.id,
  referenceNo: row.reference_no,
  callerName: row.caller_name,
  callerPhone: row.caller_phone,
  requestedPerson: row.requested_person,
  reason: row.reason,
  status: row.status,
  closedAt: toIso(row.closed_at),
  createdAt: toIso(row.created_at),
});

// The bell for everyone who rings callers back. A message that fails never undoes the request.
const tellOffice = async (row: any, again: boolean) => {
  try {
    const users = (await usersWithPermission(row.institution_id, MANAGE_CALLBACKS)).map((item) => item.userId);
    await notificationService.send(users.map((userId) => ({
      institutionId: row.institution_id, userId, kind: "CALLBACK", refKey: `callback:${row.id}`,
      title: `${again ? "Asked again" : "Call back"}: ${row.caller_name || "a caller"} wants to talk to ${row.requested_person}`,
      body: `${row.caller_phone} · ${row.reference_no}${again ? ` · asked again ${todayBd()}` : ""}`,
      link: "/admin/voice-ai/routing/callbacks", data: { callbackId: row.id, referenceNo: row.reference_no },
    })));
    realtime.toUsers(users, "callback", { callbackId: row.id, status: row.status });
  } catch (err: any) {
    console.warn("[Callbacks] notice:", err.message);
  }
};

const changed = async (row: any) => {
  try {
    const users = (await usersWithPermission(row.institution_id, MANAGE_CALLBACKS)).map((item) => item.userId);
    // Once one person has dealt with it, it stops ringing for the others.
    if (row.status !== "PENDING") for (const userId of users) await notificationService.markReadByRef(userId, `callback:${row.id}`);
    realtime.toUsers(users, "callback", { callbackId: row.id, status: row.status });
  } catch (err: any) {
    console.warn("[Callbacks] notice:", err.message);
  }
};

export const callbacksService = {
  // From the phone assistant. Sending the same request twice (a retry, or the caller ringing again
  // before anyone called back) gives the one that is already waiting.
  async request(institutionId: string, input: any) {
    const callerPhone = phoneOf(input?.callerPhone);
    const requestedPerson = text(input?.requestedPerson, "Requested person", 100, true);
    const callerName = text(input?.callerName, "Caller name", 150);
    const reason = text(input?.reason, "Reason", 1000);
    const callSessionId = text(input?.callSessionId, "Call session", 100);
    if (!(await postgresService.query("SELECT 1 FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]) fail(404, "Institution not found.");
    if (!(await entitledModules(institutionId)).has("voice-ai")) fail(409, "This institution does not use the voice assistant.");

    const { row, state } = await inTx(async (tx) => {
      const created = (await tx.query(
        `INSERT INTO voice_callbacks (id, institution_id, reference_no, caller_name, caller_phone, requested_person, reason, call_session_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (institution_id, caller_phone, LOWER(requested_person)) WHERE status = 'PENDING' DO NOTHING RETURNING *`,
        [newId(), institutionId, await nextNumber(tx, "CBK", "voice_callback_seq", todayBd()), callerName, callerPhone, requestedPerson, reason, callSessionId])).rows[0];
      if (created) {
        await addEvent(tx, created.id, { kind: "REQUESTED", name: "Voice assistant", callSessionId });
        return { row: created, state: "NEW" };
      }
      const waiting = (await tx.query(
        `SELECT * FROM voice_callbacks WHERE institution_id = $1 AND caller_phone = $2 AND LOWER(requested_person) = LOWER($3) AND status = 'PENDING' FOR UPDATE`,
        [institutionId, callerPhone, requestedPerson])).rows[0];
      if (!waiting) fail(409, "This request was just dealt with. Please send it again.");
      const sameCall = callSessionId && (await tx.query(
        "SELECT 1 FROM voice_callback_events WHERE callback_id = $1 AND call_session_id = $2 LIMIT 1", [waiting.id, callSessionId])).rows[0];
      if (sameCall) return { row: waiting, state: "SAME_CALL" };
      await addEvent(tx, waiting.id, { kind: "REPEATED", name: "Voice assistant", note: reason, callSessionId });
      return { row: waiting, state: "REPEATED" };
    });
    if (state !== "SAME_CALL") await tellOffice(row, state === "REPEATED");
    return { id: row.id, referenceNo: row.reference_no, status: row.status, alreadyWaiting: state !== "NEW" };
  },

  async list(staff: Staff, query: any) {
    const status = query.status ? oneOf(query.status, "Status", STATUSES) : "";
    const search = typeof query.search === "string" ? query.search.trim().slice(0, 100) : "";
    const digits = search.replace(/[\s()-]/g, "").replace(/^(?:\+?88)(?=01)/, "");
    const [{ rows }, { rows: totals }] = await Promise.all([
      postgresService.query(
        `SELECT * FROM voice_callbacks
         WHERE institution_id = $1 AND ($2 = '' OR status = $2)
           AND ($3 = '' OR POSITION(LOWER($3) IN LOWER(reference_no || ' ' || caller_name || ' ' || requested_person)) > 0 OR POSITION($4 IN caller_phone) > 0)
         ORDER BY (status = 'PENDING') DESC, CASE WHEN status = 'PENDING' THEN created_at END, closed_at DESC NULLS LAST
         LIMIT ${LIST_LIMIT}`,
        [staff.institutionId, status, search, digits || search]),
      postgresService.query("SELECT status, COUNT(*)::int AS n, MIN(created_at) AS oldest FROM voice_callbacks WHERE institution_id = $1 GROUP BY status", [staff.institutionId]),
    ]);
    const ids = rows.map((row: any) => row.id);
    const { rows: events } = await postgresService.query("SELECT * FROM voice_callback_events WHERE callback_id = ANY($1) ORDER BY created_at", [ids]);
    // Complaints made in the same calls tell the office what it is about, if this person may see cases.
    const seesCases = staff.permissions.includes(VIEW_CASES) || staff.permissions.includes(HANDLE_CASES);
    const calls = [...new Set(events.map((e: any) => e.call_session_id).filter(Boolean))];
    const { rows: cases } = seesCases && calls.length
      ? await postgresService.query("SELECT id, reference_no, call_session_id FROM cmp_complaints WHERE institution_id = $1 AND call_session_id = ANY($2) ORDER BY created_at", [staff.institutionId, calls])
      : { rows: [] };
    const count = (key: string) => totals.find((item: any) => item.status === key);
    return {
      counts: { PENDING: count("PENDING")?.n || 0, DONE: count("DONE")?.n || 0, CANCELLED: count("CANCELLED")?.n || 0 },
      oldestPendingAt: toIso(count("PENDING")?.oldest || null),
      limit: LIST_LIMIT,
      callbacks: rows.map((row: any) => {
        const own = events.filter((e: any) => e.callback_id === row.id);
        const ownCalls = new Set(own.map((e: any) => e.call_session_id).filter(Boolean));
        return {
          ...callbackOut(row),
          tries: own.filter((e: any) => e.kind === "NO_ANSWER").length,
          events: own.map((e: any) => ({ id: e.id, kind: e.kind, name: e.user_name, note: e.note, createdAt: toIso(e.created_at) })),
          cases: cases.filter((c: any) => ownCalls.has(c.call_session_id)).map((c: any) => ({ id: c.id, referenceNo: c.reference_no })),
        };
      }),
    };
  },

  // What the office did: rang without an answer, reached the caller, gave up (why), or took it up again.
  async act(staff: Staff, id: string, input: any) {
    const action = oneOf(input?.action, "Action", ACTIONS);
    const note = text(input?.note, "Note", 1000, action === "CANCELLED");
    const row = await inTx(async (tx) => {
      const current = (await tx.query("SELECT * FROM voice_callbacks WHERE institution_id = $1 AND id = $2 FOR UPDATE", [staff.institutionId, id])).rows[0];
      if (!current) fail(404, "Call-back request not found.");
      const open = current.status === "PENDING";
      if (action === "REOPENED" && open) fail(409, "This request is still open.");
      if (action !== "REOPENED" && !open) fail(409, `This request was already ${current.status === "DONE" ? "marked as called back" : "closed"}. Refresh the list.`);
      const status = action === "DONE" || action === "CANCELLED" ? action : "PENDING";
      const updated = (await tx.query(
        `UPDATE voice_callbacks SET status = $2::text, closed_at = CASE WHEN $2::text = 'PENDING' THEN NULL ELSE NOW() END, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, status])).rows[0];
      await addEvent(tx, id, { kind: action, userId: staff.userId, name: staff.name, note });
      return updated;
    }).catch((err: any) => {
      if (err.code === "23505") throw new HostelError(409, "This caller already has a newer request for the same person. Handle that one.");
      throw err;
    });
    await changed(row);
    return callbackOut(row);
  },
};
