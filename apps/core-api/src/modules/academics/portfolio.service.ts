import { randomBytes, timingSafeEqual } from "crypto";
import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { cleanFileName, detectMimeType } from "../hostel/hostel-documents.repository";
import { Actor, audit } from "../identity/identity.service";
import { date, email, fail, inTx, oneOf, text } from "./academics.common";
import { logEvent, normalizeStudentUid } from "./student-registry.service";

// Module 03, phase 5: skills, achievements, experience and the public digital CV.
//   The student (or a guardian for their ward) keeps the portfolio from the portal. Everything they
//   add is self-declared. An institution may confirm an item: verified by the institution, or checked
//   with an outside issuer (externally verified). Changing a verified item makes it self-declared again.
//   The public profile shows only the sections and items the student chose, and never anything
//   sensitive: no birth registration, NID, parents, address, phone, health, fees or papers.

export type Owner = { identityId: string; institutionId: string; userId: string; email: string };

export const KINDS = {
  SKILL: ["TECHNICAL", "PROGRAMMING", "COMMUNICATION", "LEADERSHIP", "CREATIVE", "SPORTS", "LANGUAGE", "OTHER"],
  ACHIEVEMENT: ["COMPETITION", "AWARD", "ACADEMIC", "CERTIFICATION", "PROJECT", "RESEARCH", "VOLUNTEER", "EXTRACURRICULAR"],
  EXPERIENCE: ["INTERNSHIP", "JOB", "VOLUNTEER_WORK", "OTHER"],
} as const;
const LEVELS = ["", "BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"] as const;
const VERIFICATION = ["SELF_DECLARED", "INSTITUTION_VERIFIED", "EXTERNALLY_VERIFIED"] as const;
export const SECTIONS: Record<string, boolean> = {
  photo: true, education: true, skills: true, achievements: true, projects: true, certifications: true, experience: true, results: false,
};
const MAX_ITEMS = 200;
const MAX_EVIDENCE = 10;
const MAX_FILE = 5 * 1024 * 1024;

const url = (value: unknown, label: string) => {
  const result = text(value, label, 500, true);
  let parsed: URL;
  try {
    parsed = new URL(result);
  } catch {
    return fail(400, `${label} must be a web address starting with https://`);
  }
  if (!["https:", "http:"].includes(parsed.protocol)) fail(400, `${label} must be a web address starting with https://`);
  return parsed.toString();
};

const itemFromRow = (row: any, evidence: any[] = []) => ({
  id: row.id,
  kind: row.kind,
  category: row.category,
  title: row.title,
  level: row.level,
  organization: row.organization,
  dateFrom: row.date_from,
  dateTo: row.date_to,
  description: row.description,
  externalReference: row.external_reference,
  isPublic: row.is_public,
  verification: row.verification,
  verifiedBy: row.verified_by,
  verifiedInstitution: row.verified_institution || "",
  verifiedInstitutionId: row.verified_institution_id,
  verifiedAt: toIso(row.verified_at),
  verificationNote: row.verification_note,
  addedByInstitution: Boolean(row.added_institution_id),
  evidence: evidence.filter((item) => item.item_id === row.id).map((item) => ({
    id: item.id, kind: item.kind, label: item.label, url: item.url, fileName: item.file_name, mimeType: item.mime_type, sizeBytes: item.size_bytes,
  })),
  updatedAt: toIso(row.updated_at),
});

const ITEM_SELECT = `SELECT p.*, t.name AS verified_institution FROM student_portfolio_items p LEFT JOIN erp_tenants t ON t.id = p.verified_institution_id`;
const EVIDENCE_SELECT = "SELECT id, item_id, kind, label, url, file_name, mime_type, size_bytes FROM student_portfolio_evidence";

const items = async (identityId: string, onlyPublic = false): Promise<any[]> => {
  const { rows } = await postgresService.query(
    `${ITEM_SELECT} WHERE p.identity_id = $1 ${onlyPublic ? "AND p.is_public" : ""} ORDER BY p.kind, p.date_from DESC NULLS LAST, p.created_at DESC`,
    [identityId]
  );
  const evidence = rows.length ? (await postgresService.query(`${EVIDENCE_SELECT} WHERE item_id = ANY($1) ORDER BY created_at`, [rows.map((row: any) => row.id)])).rows : [];
  return rows.map((row: any) => itemFromRow(row, evidence));
};

// What an item says, checked. The kind decides the categories and whether a level applies.
const itemValues = (body: any) => {
  const kind = oneOf(body?.kind, "Kind", Object.keys(KINDS) as (keyof typeof KINDS)[]);
  const values = {
    kind,
    category: oneOf(body?.category, "Category", KINDS[kind] as readonly string[]),
    title: text(body?.title, "Title", 150, true),
    level: kind === "SKILL" ? oneOf(body?.level ?? "", "Level", LEVELS) : "",
    organization: text(body?.organization, kind === "EXPERIENCE" ? "Organisation" : "Organiser or issuer", 150),
    date_from: date(body?.dateFrom, "Date"),
    date_to: date(body?.dateTo, "End date"),
    description: text(body?.description, "Description", 2000),
    external_reference: text(body?.externalReference, "Certificate number or verification link", 300),
    is_public: body?.isPublic !== false,
  };
  if (values.date_from && values.date_to && values.date_to < values.date_from) fail(400, "The end date is before the start date.");
  return values;
};
const CONTENT = ["kind", "category", "title", "level", "organization", "date_from", "date_to", "description", "external_reference"] as const;

const ownItem = async (db: any, identityId: string, itemId: string) => {
  const { rows } = await db.query("SELECT * FROM student_portfolio_items WHERE id = $1 AND identity_id = $2 FOR UPDATE", [itemId, identityId]);
  if (!rows[0]) fail(404, "Item not found.");
  return rows[0];
};

const profileOf = async (identityId: string) => {
  const { rows } = await postgresService.query("SELECT * FROM student_public_profiles WHERE identity_id = $1", [identityId]);
  const row = rows[0];
  return {
    visibility: row?.visibility || "OFF",
    shareKey: row?.share_key || null,
    headline: row?.headline || "",
    about: row?.about || "",
    contactEmail: row?.contact_email || "",
    sections: { ...SECTIONS, ...(row?.sections || {}) },
    views: row?.views || 0,
    lastViewedAt: toIso(row?.last_viewed_at),
  };
};

const actorOfOwner = (owner: Owner) => ({ institutionId: owner.institutionId, userId: owner.userId, email: owner.email });

export const portfolioService = {
  // ---- The student's own side (portal) ----

  async mine(owner: Owner) {
    const identity = (await postgresService.query("SELECT student_uid FROM student_identities WHERE id = $1", [owner.identityId])).rows[0];
    return {
      permanentId: identity?.student_uid || null,
      items: await items(owner.identityId),
      profile: await profileOf(owner.identityId),
      kinds: KINDS,
      levels: LEVELS.filter(Boolean),
    };
  },

  async saveItem(owner: Owner, body: any, itemId?: string) {
    const values = itemValues(body);
    let id = itemId || newId();
    await inTx(async (tx) => {
      if (itemId) {
        const current = await ownItem(tx, owner.identityId, itemId);
        // A verified item stays verified only while it says the same thing.
        const changed = CONTENT.some((key) => String(current[key] ?? "") !== String((values as any)[key] ?? ""));
        await tx.query(
          `UPDATE student_portfolio_items SET kind = $2, category = $3, title = $4, level = $5, organization = $6, date_from = $7, date_to = $8, description = $9,
             external_reference = $10, is_public = $11, updated_at = NOW()
             ${changed && current.verification !== "SELF_DECLARED" ? ", verification = 'SELF_DECLARED', verified_by = '', verified_institution_id = NULL, verified_at = NULL, verification_note = 'Changed after it was verified'" : ""}
           WHERE id = $1`,
          [itemId, values.kind, values.category, values.title, values.level, values.organization, values.date_from, values.date_to, values.description, values.external_reference, values.is_public]
        );
        if (changed && current.verification !== "SELF_DECLARED") {
          await logEvent(tx, owner.identityId, actorOfOwner(owner), "PORTFOLIO_UNVERIFIED", `"${values.title}" was changed after it was verified; it is self-declared again.`);
        }
        id = itemId;
        return;
      }
      const count = Number((await tx.query("SELECT COUNT(*) AS n FROM student_portfolio_items WHERE identity_id = $1", [owner.identityId])).rows[0].n);
      if (count >= MAX_ITEMS) fail(409, `A portfolio holds up to ${MAX_ITEMS} items.`);
      await tx.query(
        `INSERT INTO student_portfolio_items (id, identity_id, kind, category, title, level, organization, date_from, date_to, description, external_reference, is_public, added_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [id, owner.identityId, values.kind, values.category, values.title, values.level, values.organization, values.date_from, values.date_to, values.description, values.external_reference, values.is_public, owner.email]
      );
    });
    return (await items(owner.identityId)).find((item: any) => item.id === id);
  },

  async removeItem(owner: Owner, itemId: string) {
    await inTx(async (tx) => {
      const current = await ownItem(tx, owner.identityId, itemId);
      await tx.query("DELETE FROM student_portfolio_items WHERE id = $1", [itemId]);
      if (current.verification !== "SELF_DECLARED") await logEvent(tx, owner.identityId, actorOfOwner(owner), "PORTFOLIO_REMOVED", `Removed the verified item "${current.title}".`);
    });
    return { removed: true };
  },

  async addEvidence(owner: Owner, itemId: string, body: any) {
    const kind = oneOf(body?.kind, "Proof", ["FILE", "LINK"] as const);
    const label = text(body?.label, "Label", 150);
    const id = newId();
    await inTx(async (tx) => {
      await ownItem(tx, owner.identityId, itemId);
      const count = Number((await tx.query("SELECT COUNT(*) AS n FROM student_portfolio_evidence WHERE item_id = $1", [itemId])).rows[0].n);
      if (count >= MAX_EVIDENCE) fail(409, `An item can have up to ${MAX_EVIDENCE} proofs.`);
      if (kind === "LINK") {
        await tx.query("INSERT INTO student_portfolio_evidence (id, item_id, identity_id, kind, label, url) VALUES ($1, $2, $3, 'LINK', $4, $5)",
          [id, itemId, owner.identityId, label, url(body?.url, "Link")]);
        return;
      }
      if (typeof body?.contentBase64 !== "string" || !body.contentBase64) fail(400, "The file is empty.");
      const content = Buffer.from(body.contentBase64, "base64");
      if (content.length === 0) fail(400, "The file is empty.");
      if (content.length > MAX_FILE) fail(400, "A file must be 5 MB or smaller. Put videos on a video site and add the link.");
      const mime = detectMimeType(content);
      if (!mime) fail(400, "Only JPG, PNG and PDF files are allowed. Add videos and other work as links.");
      await tx.query(
        "INSERT INTO student_portfolio_evidence (id, item_id, identity_id, kind, label, file_name, mime_type, size_bytes, content) VALUES ($1, $2, $3, 'FILE', $4, $5, $6, $7, $8)",
        [id, itemId, owner.identityId, label, cleanFileName(body.fileName), mime, content.length, content]
      );
    });
    return { id };
  },

  async removeEvidence(owner: Owner, evidenceId: string) {
    const { rowCount } = await postgresService.query("DELETE FROM student_portfolio_evidence WHERE id = $1 AND identity_id = $2", [evidenceId, owner.identityId]);
    if (!rowCount) fail(404, "Proof not found.");
    return { removed: true };
  },

  async evidenceFile(identityId: string, evidenceId: string) {
    const { rows } = await postgresService.query("SELECT * FROM student_portfolio_evidence WHERE id = $1 AND identity_id = $2 AND kind = 'FILE'", [evidenceId, identityId]);
    if (!rows[0]) fail(404, "File not found.");
    return { fileName: rows[0].file_name, mimeType: rows[0].mime_type, contentBase64: Buffer.from(rows[0].content).toString("base64") };
  },

  async saveProfile(owner: Owner, body: any) {
    const current = await profileOf(owner.identityId);
    const visibility = oneOf(body?.visibility, "Who can see it", ["OFF", "LINK", "PUBLIC"] as const, current.visibility as any);
    if (visibility !== "OFF") {
      const { rows } = await postgresService.query("SELECT student_uid FROM student_identities WHERE id = $1", [owner.identityId]);
      if (!rows[0]?.student_uid) fail(409, "The profile can be shared once the school has verified your identity and given you a permanent Student ID.");
    }
    const sections: Record<string, boolean> = { ...current.sections };
    for (const key of Object.keys(SECTIONS)) if (typeof body?.sections?.[key] === "boolean") sections[key] = body.sections[key];
    const shareKey = body?.newShareKey === true || !current.shareKey ? randomBytes(15).toString("base64url") : current.shareKey;
    await postgresService.query(
      `INSERT INTO student_public_profiles (identity_id, visibility, share_key, headline, about, contact_email, sections, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (identity_id) DO UPDATE SET visibility = EXCLUDED.visibility, share_key = EXCLUDED.share_key, headline = EXCLUDED.headline, about = EXCLUDED.about,
         contact_email = EXCLUDED.contact_email, sections = EXCLUDED.sections, updated_at = NOW()`,
      [owner.identityId, visibility, shareKey,
        body?.headline === undefined ? current.headline : text(body.headline, "Headline", 150),
        body?.about === undefined ? current.about : text(body.about, "About", 2000),
        body?.contactEmail === undefined ? current.contactEmail : email(body.contactEmail, "Contact email") || "",
        JSON.stringify(sections)]
    );
    if (visibility !== current.visibility || shareKey !== current.shareKey) {
      await logEvent(postgresService, owner.identityId, actorOfOwner(owner), "PROFILE_SHARING",
        `Public profile ${visibility === "OFF" ? "turned off" : visibility === "LINK" ? "shared by private link" : "made public"}${shareKey !== current.shareKey && current.shareKey ? "; old private link stopped working" : ""}.`);
    }
    return profileOf(owner.identityId);
  },

  // ---- The institution's side ----

  async forStudent(institutionId: string, studentId: string) {
    const identityId = await identityHere(institutionId, studentId);
    return { items: await items(identityId), profile: await profileOf(identityId) };
  },

  // Confirm an item (the institution checked it, or checked it with the outside issuer), or withdraw that.
  async verify(actor: Actor, studentId: string, itemId: string, body: any) {
    const level = oneOf(body?.verification, "Verification", VERIFICATION);
    const note = text(body?.note, "What was checked", 500, level !== "SELF_DECLARED");
    const identityId = await identityHere(actor.institutionId, studentId);
    await inTx(async (tx) => {
      const item = await ownItem(tx, identityId, itemId);
      if (level === "SELF_DECLARED") {
        if (item.verification === "SELF_DECLARED") fail(409, "This item is not verified.");
        if (item.verified_institution_id !== actor.institutionId) fail(403, "Only the institution that verified it can withdraw the verification.");
      }
      if (level === "EXTERNALLY_VERIFIED" && !item.external_reference && !(await tx.query("SELECT 1 FROM student_portfolio_evidence WHERE item_id = $1 LIMIT 1", [itemId])).rows[0]) {
        fail(400, "External verification needs a certificate number, verification link or proof to check against.");
      }
      await tx.query(
        `UPDATE student_portfolio_items SET verification = $2, verified_by = $3, verified_institution_id = $4, verified_at = $5, verification_note = $6 WHERE id = $1`,
        level === "SELF_DECLARED" ? [itemId, level, "", null, null, note] : [itemId, level, actor.email, actor.institutionId, new Date(), note]
      );
      await logEvent(tx, identityId, actor, level === "SELF_DECLARED" ? "PORTFOLIO_UNVERIFIED" : "PORTFOLIO_VERIFIED",
        `${level === "SELF_DECLARED" ? "Withdrew the verification of" : level === "EXTERNALLY_VERIFIED" ? "Checked with the issuer:" : "Verified"} "${item.title}".${note ? ` ${note}` : ""}`);
      await audit(tx, actor, "Portfolio", "Student", studentId, `${level.replace(/_/g, " ").toLowerCase()}: ${item.title}.`);
    });
    return this.forStudent(actor.institutionId, studentId);
  },

  // Something the institution itself awarded or saw: added already verified by it.
  async addByInstitution(actor: Actor, studentId: string, body: any) {
    const values = itemValues(body);
    const note = text(body?.note, "Note", 500) || "Recorded by the institution";
    const identityId = await identityHere(actor.institutionId, studentId);
    await inTx(async (tx) => {
      await tx.query(
        `INSERT INTO student_portfolio_items (id, identity_id, kind, category, title, level, organization, date_from, date_to, description, external_reference, is_public,
           verification, verified_by, verified_institution_id, verified_at, verification_note, added_by, added_institution_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'INSTITUTION_VERIFIED', $13, $14, NOW(), $15, $13, $14)`,
        [newId(), identityId, values.kind, values.category, values.title, values.level, values.organization, values.date_from, values.date_to, values.description,
          values.external_reference, values.is_public, actor.email, actor.institutionId, note]
      );
      await logEvent(tx, identityId, actor, "PORTFOLIO_VERIFIED", `The institution recorded "${values.title}".`);
    });
    return this.forStudent(actor.institutionId, studentId);
  },

  async evidenceForStaff(institutionId: string, studentId: string, evidenceId: string) {
    return this.evidenceFile(await identityHere(institutionId, studentId), evidenceId);
  },

  // ---- The public profile ----

  async publicProfile(permanentId: unknown, key: unknown) {
    const { identity, profile } = await visibleProfile(permanentId, key);
    const show = profile.sections;
    await postgresService.query("UPDATE student_public_profiles SET views = views + 1, last_viewed_at = NOW() WHERE identity_id = $1", [identity.id]);
    const { rows: enrollments } = show.education ? await postgresService.query(
      `SELECT st.status, st.admission_date, t.name AS institution, p.name AS program,
         (SELECT MAX(ended_on) FROM acad_student_terms x WHERE x.student_id = st.id) AS left_on
       FROM acad_students st JOIN erp_tenants t ON t.id = st.institution_id JOIN acad_programs p ON p.id = st.program_id
       WHERE st.identity_id = $1 ORDER BY st.admission_date`, [identity.id]) : { rows: [] as any[] };
    const { rows: results } = show.results ? await postgresService.query(
      `SELECT t.gpa, t.outcome, t.term_no, tn.name AS institution, p.term_label, se.name AS session FROM acad_student_terms t
       JOIN erp_tenants tn ON tn.id = t.institution_id JOIN acad_programs p ON p.id = t.program_id JOIN acad_sessions se ON se.id = t.session_id
       WHERE t.identity_id = $1 AND t.gpa IS NOT NULL AND t.outcome NOT IN ('IN_PROGRESS', 'MOVED') ORDER BY t.started_on`, [identity.id]) : { rows: [] as any[] };
    const photo = show.photo ? (await postgresService.query(
      "SELECT mime_type, content FROM student_documents WHERE identity_id = $1 AND document_type = 'STUDENT_PHOTO' ORDER BY created_at DESC LIMIT 1", [identity.id])).rows[0] : null;
    const all = await items(identity.id, true);
    const wanted = (item: any) => {
      if (item.kind === "SKILL") return show.skills;
      if (item.kind === "EXPERIENCE") return show.experience;
      if (item.category === "PROJECT" || item.category === "RESEARCH") return show.projects;
      if (item.category === "CERTIFICATION") return show.certifications;
      return show.achievements;
    };
    const STATUS: Record<string, string> = { ACTIVE: "Studying", SUSPENDED: "Studying", GRADUATED: "Completed", ALUMNI: "Completed", TRANSFERRED: "Moved on (transfer)", DROPPED: "Left" };
    return {
      permanentId: identity.student_uid,
      name: identity.name_en,
      nameBn: identity.name_bn,
      headline: profile.headline,
      about: profile.about,
      contactEmail: profile.contactEmail,
      photo: photo ? `data:${photo.mime_type};base64,${Buffer.from(photo.content).toString("base64")}` : null,
      education: enrollments.map((row: any) => ({
        institution: row.institution, program: row.program, from: String(row.admission_date).slice(0, 4),
        to: ["ACTIVE", "SUSPENDED"].includes(row.status) ? null : row.left_on ? String(row.left_on).slice(0, 4) : null, status: STATUS[row.status] || "",
      })),
      results: results.map((row: any) => ({ institution: row.institution, term: `${row.term_label} ${row.term_no}`, session: row.session, gpa: toMoney(row.gpa) })),
      items: all.filter(wanted).map(({ verifiedInstitutionId, verificationNote, addedByInstitution, isPublic, ...item }: any) => ({
        ...item,
        evidence: item.evidence.map((e: any) => ({ id: e.id, kind: e.kind, label: e.label || e.fileName || e.url, url: e.url, mimeType: e.mimeType })),
      })),
      verifiedAt: identity.verified_at ? toIso(identity.verified_at) : null,
      shared: profile.visibility,
    };
  },

  async publicEvidence(permanentId: unknown, key: unknown, evidenceId: string) {
    const { identity, profile } = await visibleProfile(permanentId, key);
    const { rows } = await postgresService.query(
      `SELECT e.file_name, e.mime_type, e.content, p.kind, p.category FROM student_portfolio_evidence e JOIN student_portfolio_items p ON p.id = e.item_id
       WHERE e.id = $1 AND e.identity_id = $2 AND e.kind = 'FILE' AND p.is_public`,
      [evidenceId, identity.id]
    );
    const row = rows[0];
    const section = row && (row.kind === "SKILL" ? "skills" : row.kind === "EXPERIENCE" ? "experience" : ["PROJECT", "RESEARCH"].includes(row.category) ? "projects" : row.category === "CERTIFICATION" ? "certifications" : "achievements");
    if (!row || !profile.sections[section]) fail(404, "File not found.");
    return { fileName: row.file_name, mimeType: row.mime_type, content: Buffer.from(row.content) };
  },
};

const identityHere = async (institutionId: string, studentId: string) => {
  const { rows } = await postgresService.query(
    "SELECT identity_id FROM acad_students WHERE institution_id = $1 AND (id = $2 OR LOWER(student_no) = LOWER($2))", [institutionId, studentId]);
  if (!rows[0]?.identity_id) fail(404, "Student not found.");
  return rows[0].identity_id as string;
};

// The same answer for "no such student" and "not shared", so the page reveals nothing.
const visibleProfile = async (permanentId: unknown, key: unknown) => {
  const uid = normalizeStudentUid(permanentId);
  const hidden = () => fail(404, "This profile is not shared.");
  if (!uid) return hidden();
  const { rows } = await postgresService.query(
    "SELECT i.*, p.visibility, p.share_key FROM student_identities i JOIN student_public_profiles p ON p.identity_id = i.id WHERE i.student_uid = $1", [uid]);
  const row = rows[0];
  if (!row || row.visibility === "OFF") return hidden();
  if (row.visibility === "LINK") {
    const given = Buffer.from(String(key || ""));
    const expected = Buffer.from(row.share_key);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return hidden();
  }
  return { identity: row, profile: await profileOf(row.id) };
};
