import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { isSmtpConfigured } from "../hostel/hostel-email.service";
import { realtime } from "../../realtime/realtime";

// In-app notices for one user, kept in erp_user_notifications and pushed live over the WebSocket.
// The same ref_key for the same user is one notice: sending it again only updates it (and makes it
// unread again) when its words changed, so saving attendance twice does not alert twice.

export type NewNotice = {
  institutionId: string;
  userId: string;
  kind: string;
  title: string;
  body?: string;
  studentNo?: string | null;
  link?: string | null;
  data?: Record<string, unknown>;
  refKey: string;
};

const noticeFromRow = (row: any) => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  body: row.body,
  studentNo: row.student_no,
  link: row.link,
  data: row.data || {},
  read: Boolean(row.read_at),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

export const notificationService = {
  async unread(userId: string): Promise<number> {
    const { rows } = await postgresService.query("SELECT COUNT(*)::int AS n FROM erp_user_notifications WHERE user_id = $1 AND read_at IS NULL", [userId]);
    return rows[0].n;
  },

  // Saves and pushes. Returns the notices that are new or changed.
  async send(notices: NewNotice[]) {
    const changed: ReturnType<typeof noticeFromRow>[] = [];
    for (const n of notices) {
      const { rows } = await postgresService.query(
        `INSERT INTO erp_user_notifications (id, institution_id, user_id, kind, title, body, student_no, link, data, ref_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (user_id, ref_key) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, body = EXCLUDED.body,
           link = EXCLUDED.link, data = EXCLUDED.data, read_at = NULL, updated_at = NOW()
         WHERE erp_user_notifications.kind IS DISTINCT FROM EXCLUDED.kind OR erp_user_notifications.body IS DISTINCT FROM EXCLUDED.body
           OR erp_user_notifications.read_at IS NOT NULL AND EXCLUDED.kind IN ('CHAT', 'COMPLAINT', 'CALLBACK', 'APPLICATION')
         RETURNING *`,
        [newId(), n.institutionId, n.userId, n.kind, n.title.slice(0, 300), n.body || "", n.studentNo || null, n.link || null, JSON.stringify(n.data || {}), n.refKey]
      );
      if (!rows[0]) continue;
      const notice = noticeFromRow(rows[0]);
      changed.push(notice);
      realtime.toUser(n.userId, "notification", { notification: notice, unread: await this.unread(n.userId) });
    }
    return changed;
  },

  async list(userId: string, limit = 30) {
    const { rows } = await postgresService.query(
      "SELECT * FROM erp_user_notifications WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2", [userId, Math.min(Math.max(limit, 1), 100)]);
    return { items: rows.map(noticeFromRow), unread: await this.unread(userId) };
  },

  // Marks the given notices (or every one) read and tells the user's other tabs.
  async markRead(userId: string, ids?: unknown) {
    if (Array.isArray(ids)) {
      await postgresService.query("UPDATE erp_user_notifications SET read_at = NOW() WHERE user_id = $1 AND id = ANY($2) AND read_at IS NULL",
        [userId, ids.map(String).slice(0, 200)]);
    } else {
      await postgresService.query("UPDATE erp_user_notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL", [userId]);
    }
    const unread = await this.unread(userId);
    realtime.toUser(userId, "notification.read", { unread });
    return { unread };
  },

  async markReadByRef(userId: string, refKey: string) {
    const { rowCount } = await postgresService.query(
      "UPDATE erp_user_notifications SET read_at = NOW() WHERE user_id = $1 AND ref_key = $2 AND read_at IS NULL", [userId, refKey]);
    if (rowCount) realtime.toUser(userId, "notification.read", { unread: await this.unread(userId) });
  },

  // Marks a notice read for everyone who got it, for example when one of them has dealt with it.
  async closeRef(refKey: string) {
    const { rows } = await postgresService.query("UPDATE erp_user_notifications SET read_at = NOW() WHERE ref_key = $1 AND read_at IS NULL RETURNING user_id", [refKey]);
    for (const row of rows) realtime.toUser(row.user_id, "notification.read", { unread: await this.unread(row.user_id) });
  },

  // What the user gets by email, and where it goes.
  async preferences(userId: string) {
    const { rows } = await postgresService.query(
      `SELECT u.email, COALESCE(p.absence_email, TRUE) AS absence_email FROM erp_users u
       LEFT JOIN erp_notification_prefs p ON p.user_id = u.id WHERE u.id = $1`, [userId]);
    return { email: rows[0]?.email || "", absenceEmail: rows[0] ? rows[0].absence_email : true, emailSetUp: isSmtpConfigured() };
  },

  async setPreferences(userId: string, body: any) {
    if (typeof body?.absenceEmail !== "boolean") throw new HostelError(400, "absenceEmail must be true or false.");
    await postgresService.query(
      `INSERT INTO erp_notification_prefs (user_id, absence_email) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET absence_email = EXCLUDED.absence_email, updated_at = NOW()`, [userId, body.absenceEmail]);
    return this.preferences(userId);
  },
};
