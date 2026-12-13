import { postgresService } from "../../database/postgres";
import { isSmsConfigured } from "../applications/applications-notify.service";
import { deliveryStatus } from "../assistant/assistant-escalation.service";
import { isSmtpConfigured } from "../hostel/hostel-email.service";
import { apiUrl } from "../hostel/hostel-payment-links";
import { currentReading } from "../monitoring/monitoring.sampler";
import { flush } from "../monitoring/recorder";
import { paymentState } from "../settings/settings.service";
import { allAddresses } from "./routes-list";

// What CERIMS is really connected to, and what went through it for this institution in the last 30 days.
type Connection = { key: string; label: string; about: string; state: "READY" | "PARTLY" | "EMPTY" | "ATTENTION"; detail: string; link?: string };
const DAYS = 30;

const messageCounts = async (institutionId: string) => {
  const { rows } = await postgresService.query(
    `SELECT channel, COUNT(*) FILTER (WHERE ok)::int AS sent, COUNT(*) FILTER (WHERE NOT ok)::int AS failed FROM (
       SELECT CASE WHEN kind LIKE '%\\_SMS' THEN 'SMS' ELSE 'EMAIL' END AS channel, status = 'SENT' AS ok FROM erp_email_log
         WHERE institution_id = $1 AND created_at > NOW() - make_interval(days => $2)
       UNION ALL SELECT channel, status <> 'Failed' FROM hostel_notifications
         WHERE institution_id = $1 AND channel IN ('EMAIL', 'SMS') AND status IN ('Sent', 'Delivered', 'Failed') AND created_at > NOW() - make_interval(days => $2)
       UNION ALL SELECT 'EMAIL', email_status = 'SENT' FROM erp_user_notifications
         WHERE institution_id = $1 AND email_status IN ('SENT', 'FAILED') AND updated_at > NOW() - make_interval(days => $2)
     ) m GROUP BY channel`, [institutionId, DAYS]);
  const of = (channel: string) => {
    const row = rows.find((item: any) => item.channel === channel);
    return { sent: (row?.sent || 0) as number, failed: (row?.failed || 0) as number };
  };
  return { email: of("EMAIL"), sms: of("SMS") };
};

// Test payments are counted but never added to the money.
const payments = async (institutionId: string) => {
  const part = (label: string, table: string) =>
    `SELECT '${label}' AS label, COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed, COUNT(*) FILTER (WHERE status IN ('Failed', 'Cancelled', 'Expired'))::int AS failed,
       COUNT(*) FILTER (WHERE status IN ('Created', 'Initiated', 'Review'))::int AS open, COALESCE(SUM(amount) FILTER (WHERE status = 'Completed' AND environment = 'production'), 0)::float AS amount
     FROM ${table} WHERE institution_id = $1 AND created_at > NOW() - make_interval(days => $2)`;
  const { rows } = await postgresService.query(
    [part("Tuition and fees", "fin_online_payments"), part("Hostel rent", "hostel_gateway_transactions"), part("Library fines", "lib_fine_payments")].join(" UNION ALL "), [institutionId, DAYS]);
  return rows as { label: string; completed: number; failed: number; open: number; amount: number }[];
};

export const integrationsService = {
  async overview(institutionId: string) {
    const [pay, messages, paid, reading, tenant] = await Promise.all([
      paymentState(institutionId), messageCounts(institutionId), payments(institutionId), currentReading(),
      postgresService.query(
        `SELECT code FROM erp_tenants t WHERE id = $1
           AND EXISTS (SELECT 1 FROM erp_tenant_modules m WHERE m.tenant_id = t.id AND m.module_id = 'library' AND m.status = 'ACTIVE')`, [institutionId]),
    ]);
    const service = (key: string) => reading.services.find((item) => item.key === key)!;
    const ai = service("AI");
    const voice = service("VOICE");
    const call = deliveryStatus().call;
    const email = isSmtpConfigured();
    const sms = isSmsConfigured();
    const code = tenant.rows[0]?.code as string | undefined;
    const answering = (item: { up: boolean; detail: string }) => ({
      state: (!item.up ? "ATTENTION" : item.detail ? "PARTLY" : "READY") as Connection["state"], detail: item.up ? item.detail || "It answers." : "It does not answer.",
    });
    const connections: Connection[] = [
      { key: "bkash", label: "bKash", about: "Online payment of fees, hostel rent and library fines.", state: pay.state, detail: pay.detail, link: "/admin/api/payment-gateway" },
      { key: "email", label: "Email", about: "Receipts, reminders and notices.", state: email ? "READY" : "EMPTY", detail: email ? "The server has an email account to send from." : "The server has no email account, so no email is sent." },
      { key: "sms", label: "SMS", about: "Short notices to a phone.", state: sms ? "READY" : "EMPTY", detail: sms ? "The server has an SMS provider." : "The server has no SMS provider, so no SMS is sent." },
      { key: "ai", label: "AI service", about: "Predictions, and questions and lessons for the classroom.", ...answering(ai) },
      { key: "voice", label: "Voice and message assistant", about: "Answers questions by message, and by voice on the website.", ...answering(voice) },
      { key: "phone", label: "Phone calls", about: "Passing a question on to a person's phone.", state: call ? "READY" : "EMPTY", detail: call ? "The server has a telephone provider." : "No telephone provider is connected, so CERIMS cannot ring a phone." },
      ...(code ? [{ key: "repository", label: "Library catalogue for other systems (OAI-PMH)", about: "Other libraries and search engines can collect what your library made public.", state: "READY" as const, detail: `${apiUrl()}/api/v1/public/library/${code}/oai?verb=Identify` }] : []),
    ];
    return { days: DAYS, connections, messages, payments: paid, addresses: allAddresses().length };
  },

  // Every address, by its first word, with how often this institution used it in the last 7 days.
  async rest(institutionId: string) {
    await flush();
    const { rows } = await postgresService.query(
      `SELECT method, route, SUM(requests)::int AS requests, SUM(server_errors)::int AS failed FROM mon_api_stats
       WHERE institution_id = $1 AND hour > NOW() - INTERVAL '7 days' GROUP BY 1, 2`, [institutionId]);
    const used = new Map<string, any>(rows.map((row: any) => [`${row.method} ${row.route}`, row]));
    const areas = new Map<string, { area: string; requests: number; failed: number; addresses: { method: string; path: string; requests: number }[] }>();
    for (const { method, path } of allAddresses()) {
      const area = path.split("/")[1] || "other";
      const entry = areas.get(area) || { area, requests: 0, failed: 0, addresses: [] };
      const row = used.get(`${method} ${path}`);
      entry.requests += row?.requests || 0;
      entry.failed += row?.failed || 0;
      entry.addresses.push({ method, path, requests: row?.requests || 0 });
      areas.set(area, entry);
    }
    const list = [...areas.values()].sort((a, b) => b.requests - a.requests || a.area.localeCompare(b.area));
    return {
      base: `${apiUrl()}/api/v1`,
      total: allAddresses().length, requests: list.reduce((sum, item) => sum + item.requests, 0), areas: list,
    };
  },
};
