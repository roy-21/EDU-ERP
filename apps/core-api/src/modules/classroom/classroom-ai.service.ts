import { registerJob, runTracked } from "../monitoring/recorder";
import { config } from "../../config/environment";
import { postgresService } from "../../database/postgres";
import { newId } from "../hostel/hostel.common";
import { discussionService, VISIBLE } from "./classroom.service";

// The classroom's AI work. core-api keeps every piece of data; ai-api only computes. Jobs are done
// one at a time in the background (on a CPU an answer takes about a minute), oldest first, and
// students' questions before anything else:
//   - reading a lesson (PDF or typed text) into passages with meaning vectors
//   - answering a student's question from the class's published passages only
//   - a summary, or practice questions, from one lesson, for the teacher to check before publishing
// A question the materials cannot answer, or that fails three times, goes to the teacher as a
// discussion, so no student is left without an answer.

const MAX_ATTEMPTS = 3;
const NEAREST = 6;
const MIN_MEANING = 0.36;

export class AiUnavailable extends Error {}

// Read on every call, so a test can point core-api at its own stand-in for ai-api.
const aiBase = () => process.env.AI_API_URL || config.aiApiUrl;
const aiToken = () => process.env.SERVICE_SECRET_AI || config.serviceSecretAi;

// Any ai-api endpoint under /ai (only core-api calls ai-api, always with its service token).
export const aiRequest = async (path: string, body: unknown, timeoutMs = 300_000) => {
  let res: Response;
  try {
    res = await fetch(`${aiBase()}/ai${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", "X-Service-Token": aiToken() },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: any) {
    throw new AiUnavailable(`The AI service could not be reached (${err?.name === "TimeoutError" ? "it took too long" : "it is not running"}).`);
  }
  const json: any = await res.json().catch(() => ({}));
  if (res.status === 400) throw new Error(String(json.detail || "The AI service could not use this material."));
  if (!res.ok) throw new AiUnavailable(String(json.detail || `The AI service answered HTTP ${res.status}.`));
  return json;
};
const callAi = (path: string, body: unknown, timeoutMs = 300_000) => aiRequest(`/classroom${path}`, body, timeoutMs);

export const aiStatus = async () => {
  try {
    return { reachable: true, ...(await callAi("/status", undefined, 5_000)) };
  } catch (err: any) {
    return { reachable: false, running: false, chatReady: false, embedReady: false, error: String(err.message) };
  }
};

// ---- Passages and finding the right ones ------------------------------------------------------

const STOP = new Set(["the", "and", "for", "are", "was", "what", "which", "how", "why", "who", "when", "this", "that", "with", "from", "into", "does", "can", "you", "your", "about", "কী", "কি", "কেন", "কীভাবে", "এবং", "একটি", "এই", "যে", "করে", "হয়", "থেকে"]);
export const termsOf = (textValue: string) =>
  [...new Set((textValue.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || []).filter((word) => !STOP.has(word) && (word.length > 2 || /\p{M}|[ঀ-৿]/u.test(word))))].slice(0, 300);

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

// The class's published passages closest to the question: by meaning when vectors exist, with
// shared words as a second signal (and the only one when the embedding model is not available).
type Passage = { id: string; itemId: string; title: string; content: string };
export const nearestPassages = async (classId: string, question: string): Promise<Passage[]> => {
  const { rows } = await postgresService.query(
    `SELECT c.id, c.content, c.terms, c.embedding, c.embedding_model, i.id AS item_id, i.title FROM cls_chunks c
     JOIN cls_items i ON i.id = c.item_id JOIN cls_units u ON u.id = i.unit_id WHERE c.class_id = $1 AND ${VISIBLE}`, [classId]);
  if (!rows.length) return [];
  const words = termsOf(question);
  let vector: number[] | null = null;
  let model = "";
  if (rows.some((row: any) => row.embedding)) {
    try {
      const result = await callAi("/embed", { texts: [question] }, 120_000);
      vector = result.vectors?.[0] || null;
      model = result.model || "";
    } catch {
      vector = null; // ranking by shared words still works
    }
  }
  const ranked: { row: any; shared: number; score: number; meaning: number | null }[] = rows.map((row: any) => {
    const shared = words.filter((word) => row.terms.includes(word)).length;
    const wordScore = words.length ? shared / words.length : 0;
    const meaning = vector && row.embedding && row.embedding_model === model ? cosine(vector, row.embedding.map(Number)) : null;
    return { row, shared, score: meaning === null ? wordScore : 0.75 * meaning + 0.25 * wordScore, meaning };
  // A Bangla question about an English lesson shares no words and scores about 0.44 by meaning,
  // while an unrelated question scores about 0.30 (bge-m3). Passages above 0.36 go to the model,
  // which makes the final call and says "not found" when they do not hold the answer.
  }).filter((entry: any) => entry.shared > 0 || (entry.meaning !== null && entry.meaning > MIN_MEANING));
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, NEAREST).map(({ row }) => ({ id: row.id, itemId: row.item_id, title: row.title, content: row.content }));
};

// ---- The jobs -------------------------------------------------------------------------------------

const later = (attempts: number) => `NOW() + INTERVAL '${Math.min(2 ** Math.max(attempts - 1, 0), 30)} minutes'`;

const escalate = async (question: any, why: string) => {
  const threadId = await discussionService.start(
    { institutionId: question.institution_id, userId: question.user_id, name: question.user_name, role: "STUDENT", moderator: false },
    question.class_id,
    { title: question.question.slice(0, 120), body: `${question.question}\n\n(${why})` },
    true
  );
  return threadId;
};

const answerQuestion = async (question: any) => {
  const started = Date.now();
  const passages = await nearestPassages(question.class_id, question.question);
  const cls = (await postgresService.query(
    "SELECT c.title FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id WHERE k.id = $1", [question.class_id])).rows[0];
  let result: any = { status: "NOT_FOUND", answer: "", used: [], language: "" };
  if (passages.length) {
    result = await callAi("/answer", { question: question.question, className: cls?.title || "", passages: passages.map(({ id, title, content }) => ({ id, title, content })) });
  }
  const sources = [...new Map(passages.filter((p) => (result.used || []).includes(p.id)).map((p) => [p.itemId, { itemId: p.itemId, title: p.title }])).values()];
  let threadId: string | null = null;
  if (result.status !== "ANSWERED") threadId = await escalate(question, "The AI helper could not find this in the class materials, so it was passed to the teacher.");
  await postgresService.query(
    `UPDATE cls_ai_questions SET status = $2, answer = $3, sources = $4, language = $5, thread_id = $6, took_ms = $7, answered_at = NOW(), error = '' WHERE id = $1`,
    [question.id, result.status === "ANSWERED" ? "ANSWERED" : "NOT_FOUND", result.answer || "", JSON.stringify(sources), result.language || "", threadId, Date.now() - started]);
};

const textOfItem = async (itemId: string) => {
  const { rows } = await postgresService.query("SELECT content FROM cls_chunks WHERE item_id = $1 ORDER BY position", [itemId]);
  return rows.map((row: any) => row.content).join("\n\n");
};

const indexItem = async (item: any) => {
  const body = item.kind === "TEXT"
    ? { text: `${item.title}\n\n${item.body || ""}`, mimeType: "text/plain" }
    : { contentBase64: Buffer.from(item.content).toString("base64"), mimeType: item.mime_type };
  const result = await callAi("/prepare", { ...body, withEmbeddings: true }, 600_000);
  await postgresService.transaction(async (tx) => {
    await tx.query("DELETE FROM cls_chunks WHERE item_id = $1", [item.id]);
    for (const chunk of result.chunks || []) {
      await tx.query(
        "INSERT INTO cls_chunks (id, institution_id, class_id, item_id, position, content, terms, embedding, embedding_model) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        [newId(), item.institution_id, item.class_id, item.id, chunk.position, chunk.content, termsOf(`${item.title} ${chunk.content}`), chunk.embedding, result.embeddingModel || ""]);
    }
    const none = !(result.chunks || []).length;
    await tx.query("UPDATE cls_items SET ai_status = $2, ai_error = $3, ai_attempts = 0 WHERE id = $1", [item.id, none ? "NO_TEXT" : "READY",
      none ? (result.scanned ? "This PDF is a scanned image with no text layer, so the AI cannot read it." : "There is no text in this material.") : ""]);
  });
};

const summarizeItem = async (item: any) => {
  const result = await callAi("/summary", { text: await textOfItem(item.id) });
  await postgresService.query("UPDATE cls_items SET summary = $2, summary_status = 'DRAFT', ai_error = '', ai_attempts = 0 WHERE id = $1",
    [item.id, JSON.stringify({ summary: result.summary, points: result.points, language: result.language })]);
};

const makePractice = async (set: any) => {
  const result = await callAi("/practice", { text: await textOfItem(set.item_id), count: set.question_count });
  await postgresService.query("UPDATE cls_practice_sets SET questions = $2, status = 'DRAFT', error = '', updated_at = NOW() WHERE id = $1",
    [set.id, JSON.stringify(result.questions)]);
};

// Claims the next due job: a question, a lesson to read, a summary, or a practice set.
const claim = async (institutionId: string | null) => {
  const scope = institutionId ? "AND institution_id = $1" : "AND $1::text IS NULL";
  const take = async (sql: string) => (await postgresService.query(sql, [institutionId])).rows[0] || null;
  const question = await take(
    `UPDATE cls_ai_questions SET attempts = attempts + 1 WHERE id = (SELECT id FROM cls_ai_questions WHERE status = 'PENDING' AND next_try_at <= NOW() ${scope}
       ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if (question) return { kind: "question" as const, row: question };
  const item = await take(
    `UPDATE cls_items SET ai_attempts = ai_attempts + 1 WHERE id = (SELECT id FROM cls_items WHERE (ai_status = 'PENDING' OR summary_status = 'PENDING')
       AND ai_next_try_at <= NOW() ${scope} ORDER BY (ai_status = 'PENDING') DESC, updated_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if (item) return { kind: item.ai_status === "PENDING" ? "index" as const : "summary" as const, row: item };
  const set = await take(
    `UPDATE cls_practice_sets SET attempts = attempts + 1 WHERE id = (SELECT id FROM cls_practice_sets WHERE status = 'PENDING' AND next_try_at <= NOW() ${scope}
       ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  return set ? { kind: "practice" as const, row: set } : null;
};

// A failed job waits longer each time; after the last try it is marked failed (and a question goes to the teacher).
const failed = async (job: { kind: string; row: any }, err: any) => {
  const message = String(err?.message || "The AI could not do this.").slice(0, 500);
  const final = !(err instanceof AiUnavailable) || (job.kind === "question" ? job.row.attempts : job.kind === "practice" ? job.row.attempts : job.row.ai_attempts) >= MAX_ATTEMPTS;
  if (job.kind === "question") {
    if (final) {
      const threadId = await escalate(job.row, "The AI helper could not answer just now, so it was passed to the teacher.");
      await postgresService.query("UPDATE cls_ai_questions SET status = 'FAILED', error = $2, thread_id = $3, answered_at = NOW() WHERE id = $1", [job.row.id, message, threadId]);
    } else {
      await postgresService.query(`UPDATE cls_ai_questions SET error = $2, next_try_at = ${later(job.row.attempts)} WHERE id = $1`, [job.row.id, message]);
    }
  } else if (job.kind === "practice") {
    await postgresService.query(
      final ? "UPDATE cls_practice_sets SET status = 'FAILED', error = $2, updated_at = NOW() WHERE id = $1" : `UPDATE cls_practice_sets SET error = $2, next_try_at = ${later(job.row.attempts)} WHERE id = $1`,
      [job.row.id, message]);
  } else {
    const column = job.kind === "index" ? "ai_status" : "summary_status";
    await postgresService.query(
      final ? `UPDATE cls_items SET ${column} = 'FAILED', ai_error = $2 WHERE id = $1` : `UPDATE cls_items SET ai_error = $2, ai_next_try_at = ${later(job.row.ai_attempts)} WHERE id = $1`,
      [job.row.id, message]);
  }
};

// Does every due job (of one institution, for tests), one after another.
export const runClassroomAi = async (institutionId: string | null = null) => {
  let done = 0;
  for (let job = await claim(institutionId); job; job = await claim(institutionId)) {
    try {
      if (job.kind === "question") await answerQuestion(job.row);
      else if (job.kind === "index") await indexItem(job.row);
      else if (job.kind === "summary") await summarizeItem(job.row);
      else await makePractice(job.row);
    } catch (err) {
      await failed(job, err);
    }
    done += 1;
  }
  return done;
};

// While ai-api is not running nothing is claimed (no tries are used up); a question that has
// waited ten minutes goes to the teacher instead.
export const passStaleQuestions = async (institutionId: string | null = null) => {
  const { rows } = await postgresService.query(
    `UPDATE cls_ai_questions SET status = 'FAILED', error = 'The AI service is not running.', answered_at = NOW()
     WHERE status = 'PENDING' AND created_at < NOW() - INTERVAL '10 minutes' AND ($1::text IS NULL OR institution_id = $1) RETURNING *`, [institutionId]);
  for (const row of rows) {
    const threadId = await escalate(row, "The AI helper is not available just now, so it was passed to the teacher.");
    await postgresService.query("UPDATE cls_ai_questions SET thread_id = $2 WHERE id = $1", [row.id, threadId]);
  }
  return rows.length;
};

let busy = false;
export const startClassroomScheduler = () => {
  const seconds = Number(process.env.CLASSROOM_AI_SECONDS || 5);
  if (seconds <= 0) return;
  registerJob("classroom-ai", "Classroom: questions, lessons and summaries for the AI", seconds);
  setInterval(async () => {
    if (busy || !postgresService.isLive()) return;
    busy = true;
    try {
      await runTracked("classroom-ai", async () => {
        if ((await aiStatus()).reachable) await runClassroomAi();
        else await passStaleQuestions();
      });
    } catch (err: any) {
      console.warn("[Classroom AI]", err.message);
    } finally {
      busy = false;
    }
  }, seconds * 1000).unref();
  console.log(`[Classroom AI] Questions, lessons, summaries and practice sets go to the AI service every ${seconds}s.`);
};
