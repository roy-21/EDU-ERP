import PDFDocument from "pdfkit";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { cleanFileName, detectMimeType } from "../hostel/hostel-documents.repository";
import { fail, text } from "../academics/academics.common";
import { loadClass, Viewer } from "../classroom/classroom.service";

// Shared rules for Module 7 (Assignment & LMS). A class's teacher runs its assignments and quizzes;
// lms.manage_all lets someone run every class's; lms.view_all lets someone see them.

export type Db = PoolClient | typeof postgresService;
export const round2 = (value: number) => Math.round(value * 100) / 100;

export const canManageLms = (v: Viewer, cls: any) => v.permissions.includes("lms.manage_all") || Boolean(v.teacherId && v.teacherId === cls.teacher_id);
export const canSeeLms = (v: Viewer, cls: any) => canManageLms(v, cls) || v.permissions.includes("lms.view_all");

export const managedClass = async (db: Db, v: Viewer, classId: string) => {
  const cls = await loadClass(db, v.institutionId, classId);
  if (!canManageLms(v, cls)) fail(403, "Only this class's teacher, or someone who manages all classes' assignments, can do this.");
  return cls;
};
export const seenClass = async (db: Db, v: Viewer, classId: string) => {
  const cls = await loadClass(db, v.institutionId, classId);
  if (!canSeeLms(v, cls)) fail(403, "This is not one of your classes.");
  return cls;
};

export const when = (value: unknown, label: string, required = false): string | null => {
  if (value === undefined || value === null || value === "") {
    if (required) fail(400, `${label} is required.`);
    return null;
  }
  const time = Date.parse(String(value));
  if (Number.isNaN(time)) fail(400, `${label} must be a date and time.`);
  return new Date(time).toISOString();
};

export const number = (value: unknown, label: string, min: number, max: number, fallback?: number) => {
  if ((value === undefined || value === null || value === "") && fallback !== undefined) return fallback;
  const result = Number(value);
  if (!Number.isFinite(result) || result < min || result > max) fail(400, `${label} must be from ${min} to ${max}.`);
  return round2(result);
};

// A Word document is a zip file holding word/document.xml.
const isDocx = (content: Buffer, name: string) =>
  content.subarray(0, 2).toString("latin1") === "PK" && /\.docx$/i.test(name) && content.includes(Buffer.from("word/"));

export const MAX_FILE = 10 * 1024 * 1024;
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// An uploaded file, checked by its own bytes: PDF, JPG, PNG or Word.
export const uploaded = (file: any, label = "File") => {
  if (typeof file?.contentBase64 !== "string" || !file.contentBase64) fail(400, `${label} is empty.`);
  const content = Buffer.from(file.contentBase64, "base64");
  if (!content.length) fail(400, `${label} is empty.`);
  if (content.length > MAX_FILE) fail(400, `${label} must be 10 MB or smaller.`);
  const name = cleanFileName(file.fileName);
  const mime = detectMimeType(content) || (isDocx(content, name) ? DOCX : null);
  if (!mime) fail(400, `${label} must be a PDF, a Word document (.docx), or a JPG or PNG photo.`);
  return { name, mime: mime as string, content };
};

// Photos of a handwritten answer become one PDF, a page per photo, in the order given.
export const photosToPdf = (photos: { content: Buffer }[]) =>
  new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 24, autoFirstPage: false });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      for (const photo of photos) {
        doc.addPage();
        doc.image(photo.content, 24, 24, { fit: [547, 794], align: "center", valign: "center" });
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });

export const label = (value: unknown, name: string, max: number, required = false) => text(value, name, max, required);
