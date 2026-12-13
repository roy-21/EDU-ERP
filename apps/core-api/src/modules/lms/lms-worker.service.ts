import { registerJob, runTracked } from "../monitoring/recorder";
import { postgresService } from "../../database/postgres";
import { newId, toMoney } from "../hostel/hostel.common";
import { deliverMessage, recipientsByUserIds } from "../applications/applications-notify.service";
import { aiRequest, aiStatus, AiUnavailable } from "../classroom/classroom-ai.service";
import { finishAllOverdue } from "./quizzes.service";

// Module 7's background work, every few seconds:
//   - quiz attempts whose time is up are handed in with what was saved;
//   - students hear about new assignments and quizzes, get a reminder the day before work is due
//     (their guardians too), and hear when marks come back;
//   - AI jobs go to ai-api one at a time: questions for the bank, a feedback draft, a similarity check.

const MAX_ATTEMPTS = 3;

// ---- Text of a submission, read once and kept ------------------------------------------------------

const textOf = async (submission: any): Promise<string> => {
  if (submission.text_for_ai) return submission.text_for_ai;
  const { rows } = await postgresService.query(
    "SELECT file_name, mime_type, content FROM lms_submission_files WHERE submission_id = $1 AND mime_type NOT LIKE 'image/%' ORDER BY created_at", [submission.id]);
  const parts: string[] = [];
  for (const file of rows) {
    try {
      const result = await aiRequest("/classroom/prepare", { contentBase64: Buffer.from(file.content).toString("base64"), mimeType: file.mime_type, withEmbeddings: false }, 300_000);
      parts.push((result.chunks || []).map((c: any) => c.content).join("\n\n"));
    } catch (err) {
      if (err instanceof AiUnavailable) throw err;
      // a file that cannot be read (for example a scanned PDF) adds nothing
    }
  }
  const textValue = parts.join("\n\n").trim();
  if (textValue) await postgresService.query("UPDATE lms_submissions SET text_for_ai = $2 WHERE id = $1", [submission.id, textValue]);
  return textValue;
};

// Five-word phrases, for finding copied passages; meaning similarity catches rewording.
const phrases = (value: string) => {
  const words = (value.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []);
  const set = new Set<string>();
  for (let i = 0; i + 5 <= words.length; i += 1) set.add(words.slice(i, i + 5).join(" "));
  return set;
};
// The share of the shorter text's phrases that also appear in the other.
export const overlapOf = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const phrase of small) if (large.has(phrase)) shared += 1;
  return Math.round((shared / small.size) * 10000) / 100;
};
const cosine = (a: number[], b: number[]) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

// ---- The jobs -----------------------------------------------------------------------------------------

const makeQuestions = async (job: any) => {
  const { rows } = await postgresService.query("SELECT content FROM cls_chunks WHERE item_id = $1 ORDER BY position", [job.payload.itemId]);
  if (!rows.length) throw new Error("The lesson has no text the AI has read.");
  const result = await aiRequest("/classroom/practice", { text: rows.map((r: any) => r.content).join("\n\n"), count: job.payload.count });
  for (const q of result.questions || []) {
    await postgresService.query(
      `INSERT INTO lms_questions (id, institution_id, course_id, type, text, options, answer, explanation, points, topic, difficulty, source, status, created_by)
       VALUES ($1, $2, $3, 'MCQ', $4, $5, $6, $7, 1, $8, 'MEDIUM', 'AI', 'REVIEW', $9)`,
      [newId(), job.institution_id, job.target_id, q.question.slice(0, 2000), JSON.stringify(q.options), JSON.stringify(q.answer), (q.explanation || "").slice(0, 1000),
        String(job.payload.topic || "").slice(0, 120), `AI, asked by ${job.created_by}`]);
  }
  return { added: (result.questions || []).length };
};

const draftFeedback = async (job: any) => {
  const { rows } = await postgresService.query(
    `SELECT s.*, a.title, a.instructions, a.max_marks, r.criteria FROM lms_submissions s JOIN lms_assignments a ON a.id = s.assignment_id
     LEFT JOIN lms_rubrics r ON r.id = a.rubric_id WHERE s.id = $1`, [job.target_id]);
  const submission = rows[0];
  if (!submission) throw new Error("The submission no longer exists.");
  const textValue = await textOf(submission);
  if (!textValue) throw new Error("There is no text the AI can read in this work (photos of handwriting cannot be read).");
  const result = await aiRequest("/lms/feedback", {
    title: submission.title, instructions: submission.instructions || "", maxMarks: toMoney(submission.max_marks), text: textValue,
    rubric: (submission.criteria || []).map((c: any) => ({ id: c.id, title: c.title, levels: c.levels.map((l: any) => ({ label: l.label, points: l.points })) })),
  });
  await postgresService.query("UPDATE lms_submissions SET ai_draft = $2, ai_status = 'READY' WHERE id = $1", [submission.id, JSON.stringify(result)]);
  return { ready: true };
};

const checkSimilarity = async (job: any) => {
  const { rows } = await postgresService.query("SELECT * FROM lms_submissions WHERE assignment_id = $1 AND submitted_at IS NOT NULL", [job.target_id]);
  const texts: { id: string; text: string }[] = [];
  for (const submission of rows) {
    const value = await textOf(submission);
    if (value.length >= 100) texts.push({ id: submission.id, text: value });
  }
  let vectors: (number[] | null)[] = texts.map(() => null);
  try {
    const got: number[][] = [];
    for (let start = 0; start < texts.length; start += 32) {
      const result = await aiRequest("/classroom/embed", { texts: texts.slice(start, start + 32).map((t) => t.text.slice(0, 2000)) }, 300_000);
      got.push(...(result.vectors || []));
    }
    if (got.length === texts.length) vectors = got;
  } catch (err) {
    if (!(err instanceof AiUnavailable)) throw err;
    // copied phrases are still found without the meaning comparison
  }
  const sets = texts.map((t) => phrases(t.text));
  await postgresService.transaction(async (tx) => {
    await tx.query("DELETE FROM lms_similarity WHERE assignment_id = $1", [job.target_id]);
    for (let i = 0; i < texts.length; i += 1) {
      for (let j = i + 1; j < texts.length; j += 1) {
        const overlap = overlapOf(sets[i], sets[j]);
        const meaning = vectors[i] && vectors[j] ? Math.round(cosine(vectors[i] as number[], vectors[j] as number[]) * 1000) / 1000 : null;
        if (overlap < 10 && (meaning === null || meaning < 0.9)) continue;
        for (const [a, b] of [[i, j], [j, i]]) {
          await tx.query("INSERT INTO lms_similarity (assignment_id, submission_id, other_submission_id, overlap, meaning) VALUES ($1, $2, $3, $4, $5)",
            [job.target_id, texts[a].id, texts[b].id, overlap, meaning]);
        }
      }
    }
    await tx.query("UPDATE lms_assignments SET similarity_status = 'DONE', similarity_checked_at = NOW() WHERE id = $1", [job.target_id]);
  });
  return { compared: texts.length, skipped: rows.length - texts.length };
};

// The background run leaves test institutions ("test-...") to the test that made them, so a running
// server never sends a test's work to the real AI.
const claim = async (institutionId: string | null) =>
  (await postgresService.query(
    `UPDATE lms_ai_jobs SET attempts = attempts + 1 WHERE id = (SELECT id FROM lms_ai_jobs WHERE status = 'PENDING' AND next_try_at <= NOW()
       AND (institution_id = $1 OR ($1::text IS NULL AND institution_id NOT LIKE 'test-%')) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
    [institutionId])).rows[0] || null;

const failed = async (job: any, err: any) => {
  const message = String(err?.message || "The AI could not do this.").slice(0, 500);
  const final = !(err instanceof AiUnavailable) || job.attempts >= MAX_ATTEMPTS;
  if (!final) {
    await postgresService.query(`UPDATE lms_ai_jobs SET error = $2, next_try_at = NOW() + INTERVAL '1 minute' * POWER(2, $3) WHERE id = $1`, [job.id, message, job.attempts - 1]);
    return;
  }
  await postgresService.query("UPDATE lms_ai_jobs SET status = 'FAILED', error = $2, finished_at = NOW() WHERE id = $1", [job.id, message]);
  if (job.kind === "FEEDBACK") await postgresService.query("UPDATE lms_submissions SET ai_status = 'FAILED' WHERE id = $1", [job.target_id]);
  if (job.kind === "SIMILARITY") await postgresService.query("UPDATE lms_assignments SET similarity_status = 'FAILED' WHERE id = $1", [job.target_id]);
};

export const runLmsAi = async (institutionId: string | null = null) => {
  let done = 0;
  for (let job = await claim(institutionId); job; job = await claim(institutionId)) {
    try {
      const result = job.kind === "QUESTIONS" ? await makeQuestions(job) : job.kind === "FEEDBACK" ? await draftFeedback(job) : await checkSimilarity(job);
      await postgresService.query("UPDATE lms_ai_jobs SET status = 'DONE', result = $2, error = '', finished_at = NOW() WHERE id = $1", [job.id, JSON.stringify(result)]);
    } catch (err) {
      await failed(job, err);
    }
    done += 1;
  }
  return done;
};

// ---- Messages to students and guardians ------------------------------------------------------------

const studentUsers = async (institutionId: string, studentIds: string[], guardiansToo: boolean) => {
  if (!studentIds.length) return [];
  const { rows } = await postgresService.query(
    `SELECT u.id FROM erp_users u JOIN acad_students st ON st.institution_id = u.institution_id AND u.linked_type = 'STUDENT' AND LOWER(u.linked_id) = LOWER(st.student_no)
     WHERE st.id = ANY($1) AND u.institution_id = $2
     UNION SELECT l.guardian_user_id FROM erp_guardian_links l JOIN acad_students st ON st.institution_id = l.institution_id AND LOWER(l.student_id) = LOWER(st.student_no)
     WHERE $3::boolean AND st.id = ANY($1) AND l.institution_id = $2`, [studentIds, institutionId, guardiansToo]);
  return recipientsByUserIds(institutionId, rows.map((row: any) => row.id));
};

const classStudents = async (classId: string) =>
  (await postgresService.query(
    `SELECT st.id FROM acad_students st JOIN acad_classes k ON k.id = $1 WHERE st.status = 'ACTIVE'
       AND (st.section_id = k.section_id OR st.section_id IN (SELECT section_id FROM cls_shares WHERE class_id = $1))`, [classId])).rows.map((row: any) => row.id);

const brandOf = async (institutionId: string) => (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]?.name || "CERIMS";
const dhaka = (value: Date | string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });

export const notifyLms = async (institutionId: string | null = null) => {
  const scope = "AND (a.institution_id = $1 OR ($1::text IS NULL AND a.institution_id NOT LIKE 'test-%'))";
  // New assignments, once they are open.
  const fresh = (await postgresService.query(
    `UPDATE lms_assignments a SET announced_at = NOW() WHERE a.status = 'PUBLISHED' AND a.announced_at IS NULL AND (a.opens_at IS NULL OR a.opens_at <= NOW()) ${scope}
     RETURNING a.id, a.institution_id, a.class_id, a.title, a.due_at`, [institutionId])).rows;
  for (const a of fresh) {
    const brand = await brandOf(a.institution_id);
    for (const person of await studentUsers(a.institution_id, await classStudents(a.class_id), false)) {
      await deliverMessage(a.institution_id, person, {
        kind: "LMS", sentBy: "Assignments", brand, subject: `New assignment: ${a.title}`, title: "A new assignment", body: `${a.title} is due ${dhaka(a.due_at)}.`,
        rows: [["Due", dhaka(a.due_at)]], path: "/portal", sms: `New assignment "${a.title}", due ${dhaka(a.due_at)}.`,
      });
    }
  }
  // The day before: to students who have not handed in, and their guardians.
  const due = (await postgresService.query(
    `UPDATE lms_assignments a SET reminded_at = NOW() WHERE a.status = 'PUBLISHED' AND a.reminded_at IS NULL AND a.submission_type <> 'PAPER'
       AND a.due_at > NOW() AND a.due_at <= NOW() + INTERVAL '24 hours' ${scope} RETURNING a.id, a.institution_id, a.class_id, a.title, a.due_at`, [institutionId])).rows;
  for (const a of due) {
    const handed = new Set((await postgresService.query("SELECT student_id FROM lms_submissions WHERE assignment_id = $1", [a.id])).rows.map((row: any) => row.student_id));
    const waiting = (await classStudents(a.class_id)).filter((id: string) => !handed.has(id));
    const brand = await brandOf(a.institution_id);
    for (const person of await studentUsers(a.institution_id, waiting, true)) {
      await deliverMessage(a.institution_id, person, {
        kind: "LMS", sentBy: "Assignments", brand, subject: `Due soon: ${a.title}`, title: "Work due soon", body: `"${a.title}" is due ${dhaka(a.due_at)} and has not been handed in yet.`,
        path: "/portal", sms: `Reminder: "${a.title}" is due ${dhaka(a.due_at)} and is not handed in yet.`,
      });
    }
  }
  // Marks returned.
  const back = (await postgresService.query(
    `UPDATE lms_submissions s SET returned_notified_at = NOW() FROM lms_assignments a WHERE a.id = s.assignment_id AND s.status = 'RETURNED' AND s.returned_notified_at IS NULL
       ${scope.replaceAll("a.institution_id", "s.institution_id")} RETURNING s.student_id, s.institution_id, s.final_marks, a.title, a.max_marks`, [institutionId])).rows;
  for (const s of back) {
    const brand = await brandOf(s.institution_id);
    for (const person of await studentUsers(s.institution_id, [s.student_id], false)) {
      await deliverMessage(s.institution_id, person, {
        kind: "LMS", sentBy: "Assignments", brand, subject: `Marks returned: ${s.title}`, title: "Your work has been marked",
        body: `"${s.title}": ${toMoney(s.final_marks)} of ${toMoney(s.max_marks)}. The feedback is in the portal.`, path: "/portal",
        sms: `"${s.title}" was marked: ${toMoney(s.final_marks)}/${toMoney(s.max_marks)}.`,
      });
    }
  }
  // Quizzes, a day before they open (or when published if sooner).
  const quizzes = (await postgresService.query(
    `UPDATE lms_quizzes a SET announced_at = NOW() WHERE a.status = 'PUBLISHED' AND a.announced_at IS NULL AND a.opens_at <= NOW() + INTERVAL '24 hours'
       AND a.closes_at > NOW() ${scope} RETURNING a.id, a.institution_id, a.class_id, a.title, a.opens_at, a.closes_at, a.minutes`, [institutionId])).rows;
  for (const q of quizzes) {
    const brand = await brandOf(q.institution_id);
    for (const person of await studentUsers(q.institution_id, await classStudents(q.class_id), false)) {
      await deliverMessage(q.institution_id, person, {
        kind: "LMS", sentBy: "Quizzes", brand, subject: `Quiz: ${q.title}`, title: "A quiz is coming up",
        body: `"${q.title}" opens ${dhaka(q.opens_at)} and closes ${dhaka(q.closes_at)}. You have ${q.minutes} minutes once you start.`, path: "/portal",
        sms: `Quiz "${q.title}": ${dhaka(q.opens_at)} to ${dhaka(q.closes_at)}, ${q.minutes} min.`,
      });
    }
  }
  return fresh.length + due.length + back.length + quizzes.length;
};

let busy = false;
export const startLmsScheduler = () => {
  const seconds = Number(process.env.LMS_WORKER_SECONDS || 15);
  if (seconds <= 0) return;
  registerJob("lms", "Assignments: quiz clocks, reminders and AI jobs", seconds);
  setInterval(async () => {
    if (busy || !postgresService.isLive()) return;
    busy = true;
    try {
      await runTracked("lms", async () => {
        await finishAllOverdue();
        await notifyLms();
        if ((await aiStatus()).reachable) await runLmsAi();
      });
    } catch (err: any) {
      console.warn("[Assignments]", err.message);
    } finally {
      busy = false;
    }
  }, seconds * 1000).unref();
  console.log(`[Assignments] Quiz clocks, reminders and AI jobs run every ${seconds}s.`);
};
