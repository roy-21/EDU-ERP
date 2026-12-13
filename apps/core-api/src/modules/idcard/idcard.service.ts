import { randomBytes } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { appUrl } from "../hostel/hostel-payment-links";
import { Actor, audit } from "../identity/identity.service";
import { qrSvg } from "../library/library-desk.service";
import { finishRequest } from "../portal/student-requests.service";
import { code128 } from "./code128";

// Student ID cards. The office designs one card for the institution, issues and prints it for a
// section at once or for one student, and replaces a lost one. The QR code opens a public page that
// says whether the card is still good; the barcode is the student ID, which the library desk reads.

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newToken = () => [...randomBytes(16)].map((byte) => LETTERS[byte % LETTERS.length]).join("");
const MOST = 60;
const SOON = 30;

const addMonths = (day: string, months: number) => {
  const at = new Date(`${day}T00:00:00Z`), wanted = at.getUTCDate();
  at.setUTCDate(1);
  at.setUTCMonth(at.getUTCMonth() + months);
  at.setUTCDate(Math.min(wanted, new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate()));
  return at.toISOString().slice(0, 10);
};

const designFrom = (row: any) => ({
  layout: row?.layout || "LANDSCAPE", colour: row?.colour || "#1e3a8a", showQr: row?.show_qr ?? true, showBarcode: row?.show_barcode ?? true, showBlood: row?.show_blood ?? false, showGuardian: row?.show_guardian ?? false,
  backText: row?.back_text || "", signerName: row?.signer_name || "", signerTitle: row?.signer_title || "", validMonths: row?.valid_months || 12,
});
const designOf = async (institutionId: string) => designFrom((await postgresService.query("SELECT * FROM idc_designs WHERE institution_id = $1", [institutionId])).rows[0]);
const placeOf = async (institutionId: string) => {
  const { rows: [row] } = await postgresService.query("SELECT t.name, c.address, c.phone FROM erp_tenants t LEFT JOIN inst_campuses c ON c.institution_id = t.id AND c.is_main WHERE t.id = $1", [institutionId]);
  return { name: row.name as string, address: (row.address || "") as string, phone: (row.phone || "") as string };
};

const cardFrom = (row: any) => ({
  id: row.id, copyNo: row.copy_no, chipNo: row.chip_no, status: row.status, issuedOn: row.issued_on, validUntil: row.valid_until, printedAt: toIso(row.printed_at), handedAt: toIso(row.handed_at), closedAt: toIso(row.closed_at), note: row.note, issuedBy: row.issued_by,
});
const SECTION = "COALESCE(p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')', p.code)";
const STATE = `CASE WHEN c.id IS NULL THEN CASE WHEN EXISTS (SELECT 1 FROM idc_cards x WHERE x.student_id = st.id AND x.status = 'LOST') THEN 'LOST' ELSE 'NONE' END
  WHEN c.valid_until < $2::date THEN 'EXPIRED' WHEN c.valid_until < $2::date + ${SOON} THEN 'EXPIRING' WHEN c.handed_at IS NULL THEN 'READY' ELSE 'GOOD' END`;
const FROM = `FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN idc_cards c ON c.student_id = st.id AND c.status = 'ISSUED'`;

const locked = async (tx: any, institutionId: string, id: string) =>
  (await tx.query("SELECT c.*, st.student_no, st.full_name FROM idc_cards c JOIN acad_students st ON st.id = c.student_id WHERE c.institution_id = $1 AND c.id = $2 FOR UPDATE OF c", [institutionId, id])).rows[0] || fail(404, "Card not found.");

// Everything that stands on the cards, for printing or for the student's own screen.
const faces = async (institutionId: string, ids: string[]) => {
  const [design, place, { rows }] = await Promise.all([designOf(institutionId), placeOf(institutionId), postgresService.query(
    `SELECT c.*, st.student_no, st.full_name, st.guardian_phone, p.name AS program, ${SECTION} AS section, i.name_bn, i.blood_group, i.student_uid, f.mime_type, f.content
     FROM idc_cards c JOIN acad_students st ON st.id = c.student_id JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id
     LEFT JOIN student_identities i ON i.id = st.identity_id LEFT JOIN student_documents f ON f.identity_id = st.identity_id AND f.document_type = 'STUDENT_PHOTO'
     WHERE c.institution_id = $1 AND c.id = ANY($2) ORDER BY st.student_no`, [institutionId, ids])]);
  return {
    design: { ...design, backText: design.backText || `If found, please return this card to ${place.name}${place.address ? `, ${place.address}` : ""}${place.phone ? `. Phone: ${place.phone}` : "."}` },
    institution: place.name,
    cards: await Promise.all(rows.map(async (row: any) => ({
      ...cardFrom(row), studentNo: row.student_no, name: row.full_name, nameBn: row.name_bn || "", program: row.program, section: row.section, permanentId: row.student_uid || "",
      blood: design.showBlood ? row.blood_group || "" : "", guardianPhone: design.showGuardian ? row.guardian_phone || "" : "",
      photo: row.content ? `data:${row.mime_type};base64,${Buffer.from(row.content).toString("base64")}` : null,
      qr: design.showQr ? await qrSvg(`${appUrl()}/card/${row.token}`) : "", barcode: design.showBarcode ? code128(row.student_no) || "" : "",
    }))),
  };
};

const idsOf = (value: unknown, what: string): string[] => {
  const ids = [...new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.length > 0) : [])];
  if (!ids.length) fail(400, `Choose at least one ${what}.`);
  if (ids.length > MOST) fail(400, `Do at most ${MOST} at a time.`);
  return ids;
};

export const idCardsService = {
  design: designOf,

  async saveDesign(actor: Actor, body: any) {
    const colour = text(body?.colour, "Colour", 7, true);
    if (!/^#[0-9a-f]{6}$/i.test(colour)) fail(400, "Choose a colour.");
    // White letters stand on it.
    const [r, g, b] = [1, 3, 5].map((at) => { const value = parseInt(colour.slice(at, at + 2), 16) / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; });
    if (1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) < 4.5) fail(400, "Choose a darker colour: the white text on it could not be read.");
    const values = [
      oneOf(body?.layout, "Layout", ["LANDSCAPE", "PORTRAIT"] as const), colour.toLowerCase(), body?.showQr === true, body?.showBarcode === true, body?.showBlood === true, body?.showGuardian === true,
      text(body?.backText, "Text on the back", 400), text(body?.signerName, "Name under the signature", 150), text(body?.signerTitle, "Title under the signature", 150), whole(body?.validMonths, "Good for (months)", 1, 84),
    ];
    await inTx(async (tx) => {
      await tx.query(
        `INSERT INTO idc_designs (institution_id, layout, colour, show_qr, show_barcode, show_blood, show_guardian, back_text, signer_name, signer_title, valid_months, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (institution_id) DO UPDATE SET layout = EXCLUDED.layout, colour = EXCLUDED.colour, show_qr = EXCLUDED.show_qr, show_barcode = EXCLUDED.show_barcode, show_blood = EXCLUDED.show_blood, show_guardian = EXCLUDED.show_guardian,
           back_text = EXCLUDED.back_text, signer_name = EXCLUDED.signer_name, signer_title = EXCLUDED.signer_title, valid_months = EXCLUDED.valid_months, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [actor.institutionId, ...values, actor.email]);
      await audit(tx, actor, "student.card.design", "idc_design", actor.institutionId, "Changed the design of the student ID card.");
    });
    return designOf(actor.institutionId);
  },

  async list(institutionId: string, filters: { state: string; sectionId: string; search: string }) {
    const { rows: counts } = await postgresService.query(`SELECT ${STATE} AS state, COUNT(*)::int AS n ${FROM} WHERE st.institution_id = $1 AND st.status = 'ACTIVE' GROUP BY 1`, [institutionId, todayBd()]);
    const { rows } = await postgresService.query(
      `SELECT * FROM (SELECT st.id AS student_id, st.student_no, st.full_name, ${SECTION} AS section, ${STATE} AS state, c.id, c.copy_no, c.chip_no, c.status, c.issued_on, c.valid_until, c.printed_at, c.handed_at, c.closed_at, c.note, c.issued_by, EXISTS (SELECT 1 FROM student_documents f WHERE f.identity_id = st.identity_id AND f.document_type = 'STUDENT_PHOTO') AS has_photo,
         (SELECT r.answers->>'reason' FROM student_requests r WHERE r.institution_id = st.institution_id AND r.kind = 'ID_CARD' AND r.status = 'APPROVED' AND LOWER(r.student_no) = LOWER(st.student_no) ORDER BY r.created_at DESC LIMIT 1) AS asked
       ${FROM} WHERE st.institution_id = $1 AND st.status = 'ACTIVE' AND ($3 = '' OR st.section_id = $3) AND ($4 = '' OR st.full_name ILIKE '%' || $4 || '%' OR st.student_no ILIKE $4 || '%')) x
       WHERE $5 = '' OR x.state = $5 OR ($5 = 'ASKED' AND x.asked IS NOT NULL AND (x.state <> 'READY')) ORDER BY x.student_no LIMIT 501`,
      [institutionId, todayBd(), filters.sectionId, filters.search, filters.state]);
    const { rows: [asked] } = await postgresService.query(
      `SELECT COUNT(DISTINCT st.id)::int AS n ${FROM} JOIN student_requests r ON r.institution_id = st.institution_id AND r.kind = 'ID_CARD' AND r.status = 'APPROVED' AND LOWER(r.student_no) = LOWER(st.student_no) WHERE st.institution_id = $1 AND st.status = 'ACTIVE' AND NOT (c.id IS NOT NULL AND c.handed_at IS NULL)`, [institutionId]);
    return {
      counts: { NONE: 0, READY: 0, GOOD: 0, EXPIRING: 0, EXPIRED: 0, LOST: 0, ...Object.fromEntries(counts.map((row: any) => [row.state, row.n])), ASKED: asked.n },
      students: rows.slice(0, 500).map((row: any) => ({ id: row.student_id, studentNo: row.student_no, name: row.full_name, section: row.section, state: row.state, hasPhoto: row.has_photo, asked: row.asked, card: row.id ? cardFrom(row) : null })),
      hasMore: rows.length > 500,
    };
  },

  // New cards. A student with a good card keeps it unless "replace" is said; then the old one stops working.
  async issue(actor: Actor, body: any) {
    const ids = idsOf(body?.studentIds, "student"), replace = body?.replace === true, note = text(body?.note, "Note", 300);
    const design = await designOf(actor.institutionId), today = todayBd();
    const made: string[] = [], kept: string[] = [];
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT id, student_no, full_name, status FROM acad_students WHERE institution_id = $1 AND id = ANY($2) ORDER BY id FOR UPDATE", [actor.institutionId, ids]);
      if (rows.length !== ids.length) fail(404, "Some of these students were not found.");
      const gone = rows.find((row: any) => row.status !== "ACTIVE");
      if (gone) fail(409, `${gone.full_name} (${gone.student_no}) is not an active student.`);
      for (const student of rows) {
        const { rows: cards } = await tx.query("SELECT id, copy_no, status FROM idc_cards WHERE student_id = $1 ORDER BY copy_no DESC", [student.id]);
        const good = cards.find((card: any) => card.status === "ISSUED");
        if (good && !replace) { kept.push(student.student_no); continue; }
        if (good) await tx.query("UPDATE idc_cards SET status = 'REPLACED', closed_at = NOW(), note = $2 WHERE id = $1", [good.id, note]);
        const { rows: [request] } = await tx.query("SELECT id FROM student_requests WHERE institution_id = $1 AND kind = 'ID_CARD' AND status = 'APPROVED' AND LOWER(student_no) = LOWER($2) ORDER BY created_at DESC LIMIT 1", [actor.institutionId, student.student_no]);
        const id = newId();
        await tx.query("INSERT INTO idc_cards (id, institution_id, student_id, copy_no, token, issued_on, valid_until, request_id, issued_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
          [id, actor.institutionId, student.id, (cards[0]?.copy_no || 0) + 1, newToken(), today, addMonths(today, design.validMonths), request?.id || null, actor.email]);
        made.push(id);
      }
      if (made.length) await audit(tx, actor, "student.card.issue", "idc_card", made[0], `Issued ${made.length} student ID card(s)${replace ? " in place of earlier ones" : ""}.`);
    });
    return { issued: made.length, cardIds: made, kept };
  },

  async print(actor: Actor, body: any) {
    const ids = idsOf(body?.ids, "card"), data = await faces(actor.institutionId, ids);
    if (data.cards.length !== ids.length) fail(404, "Some of these cards were not found.");
    if (data.cards.some((card) => card.status !== "ISSUED")) fail(409, "A lost, replaced or cancelled card cannot be printed. Issue a new one.");
    if (body?.preview !== true) await postgresService.query("UPDATE idc_cards SET printed_at = NOW() WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, ids]);
    return data;
  },

  async handOver(actor: Actor, id: string) {
    await inTx(async (tx) => {
      const card = await locked(tx, actor.institutionId, id);
      if (card.status !== "ISSUED") fail(409, "This card is no longer good.");
      if (card.handed_at) fail(409, "This card was handed over already.");
      await tx.query("UPDATE idc_cards SET handed_at = NOW() WHERE id = $1", [id]);
      // The student's request is done with it.
      const waits = card.request_id && (await tx.query("SELECT status FROM student_requests WHERE id = $1", [card.request_id])).rows[0]?.status === "APPROVED";
      if (waits) await finishRequest(tx, actor, card.request_id, `ID card number ${card.copy_no} handed over`);
      await audit(tx, actor, "student.card.hand_over", "idc_card", id, `Handed the ID card to ${card.full_name} (${card.student_no}).`);
    });
    return { id, handedOver: true };
  },

  async close(actor: Actor, id: string, status: "LOST" | "CANCELLED", body: any) {
    const note = text(body?.note, "What happened", 300, status === "CANCELLED");
    await inTx(async (tx) => {
      const card = await locked(tx, actor.institutionId, id);
      if (card.status !== "ISSUED") fail(409, "This card is no longer good.");
      await tx.query("UPDATE idc_cards SET status = $2, closed_at = NOW(), note = $3 WHERE id = $1", [id, status, note]);
      await audit(tx, actor, `student.card.${status.toLowerCase()}`, "idc_card", id, `ID card of ${card.full_name} (${card.student_no}) marked ${status.toLowerCase()}${note ? `: ${note}` : "."}`);
    });
    return { id, status };
  },

  // The chip is read with a reader that types its number, like a keyboard.
  async setChip(actor: Actor, id: string, body: any) {
    const chip = text(body?.chipNo, "Chip number", 64);
    if (chip && !/^[A-Za-z0-9:_-]{4,64}$/.test(chip)) fail(400, "A chip number has 4 to 64 letters and digits.");
    await inTx(async (tx) => {
      const card = await locked(tx, actor.institutionId, id);
      if (card.status !== "ISSUED") fail(409, "This card is no longer good.");
      await tx.query("UPDATE idc_cards SET chip_no = $2 WHERE id = $1", [id, chip || null]);
      await audit(tx, actor, "student.card.chip", "idc_card", id, `${chip ? "Set" : "Removed"} the chip number of the ID card of ${card.full_name} (${card.student_no}).`);
    });
    return { id, chipNo: chip || null };
  },

  async history(institutionId: string, studentId: string) {
    return (await postgresService.query("SELECT * FROM idc_cards WHERE institution_id = $1 AND student_id = $2 ORDER BY copy_no DESC", [institutionId, studentId])).rows.map(cardFrom);
  },

  // For the student and their guardian.
  async ofStudent(institutionId: string, studentNo: string) {
    const { rows: [card] } = await postgresService.query("SELECT c.id FROM idc_cards c JOIN acad_students st ON st.id = c.student_id WHERE c.institution_id = $1 AND LOWER(st.student_no) = LOWER($2) ORDER BY c.copy_no DESC LIMIT 1", [institutionId, studentNo]);
    return card ? faces(institutionId, [card.id]) : null;
  },
  async reportLost(actor: Actor, studentNo: string) {
    const { rows: [card] } = await postgresService.query("SELECT c.id FROM idc_cards c JOIN acad_students st ON st.id = c.student_id WHERE c.institution_id = $1 AND LOWER(st.student_no) = LOWER($2) AND c.status = 'ISSUED'", [actor.institutionId, studentNo]);
    if (!card) fail(404, "There is no good card to report.");
    return this.close(actor, card.id, "LOST", { note: "Reported from the portal" });
  },

  // Anyone who was shown a card. A card that is not good says only whom to give it back to.
  async check(token: string) {
    const { rows: [row] } = await postgresService.query(
      `SELECT c.status, c.valid_until, c.institution_id, st.student_no, st.full_name, st.status AS student_status, p.name AS program FROM idc_cards c JOIN acad_students st ON st.id = c.student_id JOIN acad_programs p ON p.id = st.program_id WHERE c.token = $1`, [String(token).toUpperCase().slice(0, 32)]);
    if (!row) return fail(404, "No card has this code.");
    const place = await placeOf(row.institution_id);
    const result = row.status !== "ISSUED" ? row.status : row.student_status !== "ACTIVE" ? "LEFT" : row.valid_until < todayBd() ? "EXPIRED" : "VALID";
    return { result, institution: place.name, address: place.address, phone: place.phone, ...(result === "VALID" ? { name: row.full_name, studentNo: row.student_no, program: row.program, validUntil: row.valid_until } : {}) };
  },
};
