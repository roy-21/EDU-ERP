import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { audit } from "../identity/identity.service";
import { fail, text, whole } from "../academics/academics.common";
import { Researcher, mustUse, resolvePaper } from "./research.service";

// Likes, star ratings and comments on research papers. Anyone who may read a paper may react to it:
// a private paper's own institution, a public paper's readers anywhere on the platform. Authors do
// not like or rate their own papers. Someone blocked from posting may still read and like, but not
// comment or rate. The paper's institution moderates its comments: its research coordinators hide
// (with a reason the writer sees) or delete them; the paper's author may delete comments on it;
// writers edit or delete their own.

const KIND: Record<string, string> = { STUDENT: "Student", TEACHER: "Teacher", STAFF: "Staff" };
const n = (value: unknown) => Number(value ?? 0);

const mayContribute = (r: Researcher) => {
  const block = r.blocks.find((b) => b.scope === "POST");
  if (block) fail(403, `You are blocked from posting in the research module: ${block.reason}`);
};
const moderates = (r: Researcher, paper: any) => r.canManagePapers && paper.institution_id === r.institutionId;

const reactions = async (paperId: string, userId: string) => {
  const row = (await postgresService.query(
    `SELECT (SELECT COUNT(*) FROM research_likes WHERE paper_id = $1) AS likes,
       EXISTS (SELECT 1 FROM research_likes WHERE paper_id = $1 AND user_id = $2) AS liked,
       (SELECT ROUND(AVG(rating), 1) FROM research_ratings WHERE paper_id = $1) AS average,
       (SELECT COUNT(*) FROM research_ratings WHERE paper_id = $1) AS count,
       (SELECT rating FROM research_ratings WHERE paper_id = $1 AND user_id = $2) AS mine`, [paperId, userId])).rows[0];
  return { likes: n(row.likes), likedByMe: row.liked, rating: { average: row.average === null ? null : Number(row.average), count: n(row.count) }, myRating: row.mine === null ? null : Number(row.mine) };
};

const commentFromRow = (row: any, r: Researcher, paper: any) => {
  const mine = row.user_id === r.userId;
  return {
    id: row.id, parentId: row.parent_id, body: row.body, status: row.status,
    author: { name: row.user_name, kind: KIND[row.user_kind] || "Reader", institution: row.institution, isPaperAuthor: row.user_id === paper.author_user_id },
    hiddenReason: mine || moderates(r, paper) ? row.hidden_reason : undefined,
    mine,
    canEdit: mine,
    canDelete: mine || paper.author_user_id === r.userId || moderates(r, paper),
    canHide: moderates(r, paper) && !mine,
    createdAt: toIso(row.created_at), editedAt: toIso(row.edited_at),
  };
};

const loadComment = async (r: Researcher, commentId: string) => {
  const row = (await postgresService.query("SELECT * FROM research_comments WHERE id = $1", [String(commentId).slice(0, 64)])).rows[0];
  if (!row) fail(404, "Comment not found.");
  const paper = await resolvePaper(r, row.paper_id);
  if (row.status === "HIDDEN" && row.user_id !== r.userId && !moderates(r, paper)) fail(404, "Comment not found.");
  return { row, paper };
};

export const socialService = {
  async like(r: Researcher, paperId: string, on: boolean) {
    mustUse(r);
    const paper = await resolvePaper(r, paperId);
    if (paper.author_user_id === r.userId) fail(409, "You cannot like your own paper.");
    if (paper.status !== "POSTED") fail(409, "Only posted papers can be liked.");
    if (on) {
      await postgresService.query("INSERT INTO research_likes (paper_id, user_id, user_institution_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [paper.id, r.userId, r.institutionId]);
    } else {
      await postgresService.query("DELETE FROM research_likes WHERE paper_id = $1 AND user_id = $2", [paper.id, r.userId]);
    }
    return reactions(paper.id, r.userId);
  },

  async rate(r: Researcher, paperId: string, value: unknown) {
    mustUse(r);
    mayContribute(r);
    const paper = await resolvePaper(r, paperId);
    if (paper.author_user_id === r.userId) fail(409, "You cannot rate your own paper.");
    if (paper.status !== "POSTED") fail(409, "Only posted papers can be rated.");
    if (value === null) {
      await postgresService.query("DELETE FROM research_ratings WHERE paper_id = $1 AND user_id = $2", [paper.id, r.userId]);
    } else {
      const rating = whole(value, "Rating", 1, 5);
      await postgresService.query(
        `INSERT INTO research_ratings (paper_id, user_id, user_institution_id, rating) VALUES ($1, $2, $3, $4)
         ON CONFLICT (paper_id, user_id) DO UPDATE SET rating = $4, updated_at = NOW()`, [paper.id, r.userId, r.institutionId, rating]);
    }
    return reactions(paper.id, r.userId);
  },

  // The comments of a paper, oldest first, replies under their comment.
  async comments(r: Researcher, paperId: string) {
    mustUse(r);
    const paper = await resolvePaper(r, paperId);
    const { rows } = await postgresService.query(
      `SELECT c.*, tn.name AS institution FROM research_comments c JOIN erp_tenants tn ON tn.id = c.user_institution_id
       WHERE c.paper_id = $1 AND (c.status = 'VISIBLE' OR c.user_id = $2 OR $3::boolean) ORDER BY c.created_at LIMIT 1000`,
      [paper.id, r.userId, moderates(r, paper)]);
    const all = rows.map((row: any) => commentFromRow(row, r, paper));
    return {
      ...(await reactions(paper.id, r.userId)),
      canComment: paper.status === "POSTED" && !r.blocks.some((b) => b.scope === "POST"),
      canReact: paper.status === "POSTED" && paper.author_user_id !== r.userId,
      comments: all.filter((c: any) => !c.parentId).map((c: any) => ({ ...c, replies: all.filter((reply: any) => reply.parentId === c.id) })),
    };
  },

  async addComment(r: Researcher, paperId: string, body: any) {
    mustUse(r);
    mayContribute(r);
    const paper = await resolvePaper(r, paperId);
    if (paper.status !== "POSTED") fail(409, "Comments open once the paper is posted.");
    const words = text(body?.body, "Comment", 2000, true);
    let parentId: string | null = null;
    if (body?.parentId) {
      const parent = (await postgresService.query("SELECT id, parent_id FROM research_comments WHERE id = $1 AND paper_id = $2 AND status = 'VISIBLE'", [String(body.parentId), paper.id])).rows[0];
      if (!parent) fail(404, "The comment you reply to is gone.");
      // Replies are one level deep: a reply to a reply joins its thread.
      parentId = parent.parent_id || parent.id;
    }
    const id = newId();
    await postgresService.query(
      `INSERT INTO research_comments (id, paper_id, parent_id, user_id, user_name, user_kind, user_institution_id, body) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, paper.id, parentId, r.userId, r.name, r.kind, r.institutionId, words]);
    return this.comments(r, paper.id);
  },

  async editComment(r: Researcher, commentId: string, body: any) {
    mustUse(r);
    mayContribute(r);
    const { row, paper } = await loadComment(r, commentId);
    if (row.user_id !== r.userId) fail(403, "Only the writer can edit a comment.");
    await postgresService.query("UPDATE research_comments SET body = $2, edited_at = NOW() WHERE id = $1", [row.id, text(body?.body, "Comment", 2000, true)]);
    return this.comments(r, paper.id);
  },

  // The writer, the paper's author, or the paper's institution's coordinators.
  async removeComment(r: Researcher, commentId: string) {
    mustUse(r);
    const { row, paper } = await loadComment(r, commentId);
    const writer = row.user_id === r.userId;
    if (!writer && paper.author_user_id !== r.userId && !moderates(r, paper)) fail(403, "You cannot delete this comment.");
    await postgresService.query("DELETE FROM research_comments WHERE id = $1", [row.id]);
    if (!writer) {
      await audit(postgresService, r.actor, "research.comment.delete", "research_comment", row.id,
        `Deleted a comment by ${row.user_name} on "${paper.title}": ${String(row.body).slice(0, 200)}`);
    }
    return this.comments(r, paper.id);
  },

  async hideComment(r: Researcher, commentId: string, body: any, hidden: boolean) {
    mustUse(r);
    const { row, paper } = await loadComment(r, commentId);
    if (!moderates(r, paper)) fail(403, "Only the paper's institution's research coordinators can hide comments.");
    const reason = hidden ? text(body?.reason, "Reason", 500, true) : "";
    await postgresService.query("UPDATE research_comments SET status = $2, hidden_reason = $3, hidden_by = $4 WHERE id = $1",
      [row.id, hidden ? "HIDDEN" : "VISIBLE", reason, hidden ? r.actor.email : ""]);
    await audit(postgresService, r.actor, `research.comment.${hidden ? "hide" : "show"}`, "research_comment", row.id,
      hidden ? `Hid a comment by ${row.user_name} on "${paper.title}": ${reason}` : `Showed a comment by ${row.user_name} again.`);
    return this.comments(r, paper.id);
  },
};
