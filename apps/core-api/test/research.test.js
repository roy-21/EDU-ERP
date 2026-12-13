// Needs PostgreSQL. Module 15, Research Management: who may post and read research papers (given by
// the institution, students included), public links that work without signing in, an author's
// public page, hiding and deleting papers, and blocking people from the module, posting or reading.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const { createApp } = require("../dist/app");
const { config } = require("../dist/config/environment");
const { postgresService } = require("../dist/database/postgres");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
const clients = [];
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

test.before(async () => {
  await postgresService.initialize();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});
test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};

// An institution with an admin, and people made on demand: each gets their own account.
const institution = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const person = async (name, role, linkedType = null) => {
    const id = `u-${randomUUID()}`;
    await postgresService.query(
      `INSERT INTO erp_users (id, institution_id, username, email, full_name, password_hash, role, must_change_password, password_changed_at, linked_type, linked_id)
       VALUES ($1, $2, $1, $3, $4, '!test', $5, FALSE, NOW() - INTERVAL '1 hour', $6, $7)`,
      [id, ctx.institution, `${id}@example.com`, name, role, linkedType, linkedType ? `N-${id.slice(2, 10)}` : null]);
    const token = jwt.sign({ userId: id, institutionId: ctx.institution, role, email: `${id}@example.com` }, config.jwtSecret);
    const as = async (method, path, body, raw) => {
      const headers = { Authorization: `Bearer ${token}` };
      if (raw) Object.assign(headers, { "Content-Type": "application/octet-stream", "X-File-Name": "paper.pdf" });
      else if (body) headers["Content-Type"] = "application/json";
      const res = await fetch(`${baseUrl}${path}`, { method, headers, body: raw || (body ? JSON.stringify(body) : undefined) });
      const type = res.headers.get("content-type") || "";
      if (type.includes("json")) { const json = await res.json(); return { status: res.status, data: json.data, error: json.error }; }
      return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), type };
    };
    return { id, name, as };
  };
  return { ctx, person, admin: (m, p, b) => ctx.call(m, p, b) };
};
const anon = async (path) => {
  const res = await fetch(`${baseUrl}${path}`);
  const type = res.headers.get("content-type") || "";
  if (type.includes("json")) { const json = await res.json(); return { status: res.status, data: json.data, error: json.error }; }
  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), type };
};
const tokenOf = (url) => url.split("/").pop();

test("research papers: access given by the institution, posting and reading, public links, an author page, hiding, blocking and deleting", live(async () => {
  const { ctx, person, admin } = await institution();
  const rina = await person("Rina Das", "STUDENT", "STUDENT");
  const tanim = await person("Tanim Hasan", "STUDENT", "STUDENT");
  const coordinator = await person("Dr. Karim", "RESEARCH_COORDINATOR");

  // Nobody may do anything until the institution says so.
  let me = ok(await rina.as("GET", "/research/me"));
  assert.deepStrictEqual([me.canUse, me.canPost, me.canRead], [false, false, false]);
  assert.strictEqual((await rina.as("POST", "/research/files", null, PDF)).status, 403);
  assert.strictEqual((await rina.as("GET", "/research/papers")).status, 403);
  assert.deepStrictEqual(ok(await rina.as("GET", "/research/papers?mine=1")), []);
  assert.strictEqual((await tanim.as("GET", "/research/access")).status, 403, "only access managers see people");

  // The admin lets Rina post and read, and Tanim only read.
  ok(await admin("POST", "/research/access/rights", { userIds: [rina.id], read: true, post: true }));
  ok(await admin("POST", "/research/access/rights", { userIds: [tanim.id], read: true }));
  me = ok(await rina.as("GET", "/research/me"));
  assert.deepStrictEqual([me.canUse, me.canPost, me.canRead, me.canManagePapers], [true, true, true, false]);
  const overrides = (await postgresService.query("SELECT permission_key, effect FROM erp_user_permission_overrides WHERE user_id = $1 ORDER BY permission_key", [rina.id])).rows;
  assert.deepStrictEqual(overrides.map((o) => [o.permission_key, o.effect]), [["research.create", "ALLOW"], ["research.read", "ALLOW"]], "the same overrides the users page shows");

  // Rina posts a paper (a file is needed to post; a draft may wait for it).
  assert.strictEqual((await rina.as("POST", "/research/files", null, PNG)).status, 400, "a paper is a PDF, Word or PowerPoint file");
  const file = ok(await rina.as("POST", "/research/files", null, PDF), 201);
  assert.strictEqual((await rina.as("POST", "/research/papers", { title: "No File Yet", status: "POSTED" })).status, 400);
  const draft = ok(await rina.as("POST", "/research/papers", { title: "Unfinished Idea", status: "DRAFT" }), 201);
  const paper = ok(await rina.as("POST", "/research/papers", { title: "Salinity and Rice Yield in Coastal Bangladesh", coAuthors: "A. Rahman", abstract: "We measure how salt lowers rice yield.",
    keywords: "salinity, rice", field: "Agronomy", paperType: "JOURNAL_ARTICLE", venue: "Bangladesh Journal of Agriculture", publishedYear: 2026, fileId: file.fileId }), 201);
  assert.deepStrictEqual([paper.status, paper.visibility, paper.authorName, paper.authorKind, paper.publicUrl, paper.mine], ["POSTED", "INTERNAL", "Rina Das", "STUDENT", null, true]);

  // Tanim reads it, but not the draft; he cannot post or edit.
  let list = ok(await tanim.as("GET", "/research/papers?search=salinity"));
  assert.deepStrictEqual(list.map((p) => p.title), ["Salinity and Rice Yield in Coastal Bangladesh"]);
  assert.strictEqual(ok(await tanim.as("GET", "/research/papers")).some((p) => p.id === draft.id), false);
  assert.strictEqual((await tanim.as("GET", `/research/papers/${draft.id}`)).status, 404);
  assert.strictEqual((await tanim.as("POST", "/research/files", null, PDF)).status, 403);
  assert.strictEqual((await tanim.as("PUT", `/research/papers/${paper.id}`, { title: "Mine now" })).status, 403);
  const read = await tanim.as("GET", `/research/papers/${paper.id}/file`);
  assert.deepStrictEqual([read.status, read.buffer.equals(PDF)], [200, true]);
  assert.strictEqual(ok(await rina.as("GET", `/research/papers/${paper.id}`)).views, 1, "the author's own opening is not counted; Tanim's is");

  // Public: anyone with the link, no sign-in. A new link cuts off the old one.
  const shared = ok(await rina.as("POST", `/research/papers/${paper.id}/visibility`, { visibility: "PUBLIC" }));
  assert.ok(shared.publicUrl.includes("/research/p/"));
  assert.strictEqual(ok(await tanim.as("GET", `/research/papers/${paper.id}`)).publicUrl, undefined, "the link is the author's to share");
  const linkA = tokenOf(shared.publicUrl);
  const open = ok(await anon(`/public/research/p/${linkA}`));
  assert.deepStrictEqual([open.title, open.authorName, open.venue], [paper.title, "Rina Das", "Bangladesh Journal of Agriculture"]);
  assert.strictEqual((await anon(`/public/research/p/${linkA}/file`)).status, 200);
  const renewed = ok(await rina.as("POST", `/research/papers/${paper.id}/new-link`));
  assert.strictEqual((await anon(`/public/research/p/${linkA}`)).status, 404, "the old link stops working");
  const linkB = tokenOf(renewed.publicUrl);
  assert.strictEqual(ok(await anon(`/public/research/p/${linkB}`)).reads, 2, "Tanim's reading and one public reading");
  assert.strictEqual((await rina.as("POST", `/research/papers/${draft.id}/visibility`, { visibility: "PUBLIC" })).status, 409, "post it first");

  // All her papers public at once, and her public page listing them.
  const second = ok(await rina.as("POST", "/research/papers", { title: "Soil Testing Kits", fileId: ok(await rina.as("POST", "/research/files", null, PDF), 201).fileId }), 201);
  assert.strictEqual(ok(await rina.as("POST", "/research/my/visibility", { visibility: "PUBLIC" })).changed, 1);
  const page = ok(await rina.as("PUT", "/research/my/page", { enabled: true, bio: "MSc student, agronomy." }));
  const authorPage = ok(await anon(`/public/research/a/${tokenOf(page.url)}`));
  assert.deepStrictEqual([authorPage.name, authorPage.bio, authorPage.papers.map((p) => p.title).sort()], ["Rina Das", "MSc student, agronomy.", ["Salinity and Rice Yield in Coastal Bangladesh", "Soil Testing Kits"]]);
  assert.strictEqual(ok(await anon(`/public/research/p/${linkB}`)).authorPage, tokenOf(page.url));
  ok(await rina.as("POST", "/research/my/visibility", { visibility: "INTERNAL" }));
  assert.strictEqual((await anon(`/public/research/p/${linkB}`)).status, 404, "private again");
  assert.strictEqual(ok(await anon(`/public/research/a/${tokenOf(page.url)}`)).papers.length, 0);
  ok(await rina.as("POST", `/research/papers/${paper.id}/visibility`, { visibility: "PUBLIC" }));
  assert.strictEqual((await anon(`/public/research/p/${linkB}`)).status, 200, "public again, same link");

  // The coordinator hides a paper: readers and the public lose it; the author sees why.
  assert.strictEqual((await tanim.as("POST", `/research/papers/${paper.id}/block`, { reason: "x" })).status, 403);
  assert.strictEqual((await coordinator.as("POST", `/research/papers/${paper.id}/block`, {})).status, 400, "a reason is needed");
  ok(await coordinator.as("POST", `/research/papers/${paper.id}/block`, { reason: "Copied text; under review." }));
  assert.strictEqual((await tanim.as("GET", `/research/papers/${paper.id}`)).status, 404);
  assert.strictEqual((await anon(`/public/research/p/${linkB}`)).status, 404);
  const hidden = ok(await rina.as("GET", `/research/papers/${paper.id}`));
  assert.deepStrictEqual([hidden.blocked, hidden.blockReason], [true, "Copied text; under review."]);
  assert.deepStrictEqual(ok(await coordinator.as("GET", "/research/papers?status=BLOCKED")).map((p) => p.id), [paper.id]);
  ok(await coordinator.as("POST", `/research/papers/${paper.id}/unblock`, {}));
  assert.strictEqual((await anon(`/public/research/p/${linkB}`)).status, 200);

  // Blocks: from reading, from posting, from the whole module. They win over permissions.
  assert.strictEqual((await coordinator.as("POST", `/research/access/${tanim.id}/block`, { scope: "READ" })).status, 400, "a reason is needed");
  ok(await coordinator.as("POST", `/research/access/${tanim.id}/block`, { scope: "READ", reason: "Shared papers outside" }));
  const noRead = await tanim.as("GET", "/research/papers");
  assert.ok(noRead.status === 403 && noRead.error.includes("blocked from reading"));
  assert.deepStrictEqual(ok(await tanim.as("GET", "/research/me")).blocks.map((b) => [b.scope, b.reason]), [["READ", "Shared papers outside"]]);
  ok(await coordinator.as("DELETE", `/research/access/${tanim.id}/block/READ`));
  assert.strictEqual((await tanim.as("GET", "/research/papers")).status, 200);

  ok(await coordinator.as("POST", `/research/access/${rina.id}/block`, { scope: "POST", reason: "Too many duplicates" }));
  assert.strictEqual((await rina.as("POST", "/research/files", null, PDF)).status, 403);
  assert.strictEqual((await rina.as("PUT", `/research/papers/${paper.id}`, { title: "Edit" })).status, 403);
  assert.strictEqual((await rina.as("GET", "/research/papers")).status, 200, "she may still read");
  ok(await coordinator.as("POST", `/research/access/${rina.id}/block`, { scope: "ALL", reason: "Misconduct hearing" }));
  const out = await rina.as("GET", "/research/papers?mine=1");
  assert.ok(out.status === 403 && out.error.includes("Misconduct hearing"));
  assert.deepStrictEqual([ok(await rina.as("GET", "/research/me")).blockedFromModule, ok(await rina.as("GET", "/research/me")).canUse], [true, false]);
  const people = ok(await coordinator.as("GET", "/research/access?kind=STUDENT"));
  const rinaRow = people.find((p) => p.userId === rina.id);
  assert.deepStrictEqual([rinaRow.mayPost, rinaRow.mayRead, rinaRow.papers, rinaRow.blocks.map((b) => b.scope).sort()], [true, true, 3, ["ALL", "POST"]]);
  ok(await coordinator.as("DELETE", `/research/access/${rina.id}/block/ALL`));
  ok(await coordinator.as("DELETE", `/research/access/${rina.id}/block/POST`));
  assert.strictEqual((await coordinator.as("POST", `/research/access/${(await ensureUser("ADMIN", ctx.institution))}/block`, { scope: "ALL", reason: "x" })).status, 409, "people who run the module cannot be blocked");
  assert.strictEqual((await coordinator.as("POST", `/research/access/${coordinator.id}/block`, { scope: "ALL", reason: "x" })).status, 409);

  // Deleting: the author her own; the coordinator anyone's, with a reason.
  assert.strictEqual((await tanim.as("DELETE", `/research/papers/${second.id}`, {})).status, 404);
  assert.strictEqual((await coordinator.as("DELETE", `/research/papers/${second.id}`, {})).status, 400, "a reason is needed");
  ok(await coordinator.as("DELETE", `/research/papers/${second.id}`, { reason: "Duplicate of another paper" }));
  ok(await rina.as("DELETE", `/research/papers/${draft.id}`, {}));
  assert.deepStrictEqual(ok(await rina.as("GET", "/research/papers?mine=1")).map((p) => p.id), [paper.id]);
  const log = (await postgresService.query("SELECT summary FROM erp_audit_log WHERE institution_id = $1 AND action = 'research.paper.delete' ORDER BY created_at", [ctx.institution])).rows;
  assert.ok(log.some((row) => row.summary.includes("Duplicate of another paper")));

  // Taking reading away again; another institution sees nothing; without the subscription the module is closed.
  ok(await admin("POST", "/research/access/rights", { userIds: [tanim.id], read: false }));
  assert.strictEqual((await tanim.as("GET", "/research/papers")).status, 403);
  const other = await institution();
  const stranger = await other.person("Outsider", "ADMIN");
  assert.strictEqual(ok(await stranger.as("GET", `/research/papers/${paper.id}`)).institution, (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [ctx.institution])).rows[0].name, "public: other institutions read it");
  assert.strictEqual((await stranger.as("PUT", `/research/papers/${paper.id}`, { title: "x" })).status, 404, "but only the author edits");
  assert.strictEqual((await stranger.as("POST", `/research/papers/${paper.id}/block`, { reason: "x" })).status, 404, "and only its own institution moderates");
  ok(await rina.as("POST", `/research/papers/${paper.id}/visibility`, { visibility: "INTERNAL" }));
  assert.strictEqual((await stranger.as("GET", `/research/papers/${paper.id}`)).status, 404, "private: its own institution only");
  ok(await rina.as("POST", `/research/papers/${paper.id}/visibility`, { visibility: "PUBLIC" }));
  const summary = ok(await coordinator.as("GET", "/research/summary"));
  assert.deepStrictEqual([summary.posted, summary.public, summary.authors, summary.fields.map((f) => f.field)], [1, 1, 1, ["Agronomy"]]);
  await postgresService.query("DELETE FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id = 'research'", [ctx.institution]);
  assert.strictEqual((await rina.as("GET", "/research/me")).status, 403);
  assert.strictEqual((await anon(`/public/research/p/${linkB}`)).status, 404, "public links close with the subscription");
}));

test("research reactions: public papers across institutions, likes, ratings and comments with replies, moderation by the paper's institution", live(async () => {
  const a = await institution();
  const b = await institution();
  const rina = await a.person("Rina Das", "STUDENT", "STUDENT");
  const mitu = await a.person("Mitu Akter", "STUDENT", "STUDENT");
  const coordinator = await a.person("Dr. Karim", "RESEARCH_COORDINATOR");
  const outsider = await b.person("Prof. Alam", "TEACHER", "TEACHER");
  const noAccess = await b.person("Visitor", "STAFF");
  ok(await a.admin("POST", "/research/access/rights", { userIds: [rina.id, mitu.id], read: true, post: true }));
  ok(await b.admin("POST", "/research/access/rights", { userIds: [outsider.id], read: true, post: true }));
  const bName = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [b.ctx.institution])).rows[0].name;
  const fileId = async (who) => ok(await who.as("POST", "/research/files", null, PDF), 201).fileId;
  const open = ok(await rina.as("POST", "/research/papers", { title: "Open Rice Paper", field: "Agronomy", visibility: "PUBLIC", fileId: await fileId(rina) }), 201);
  const closed = ok(await rina.as("POST", "/research/papers", { title: "Private Rice Notes", fileId: await fileId(rina) }), 201);

  // The platform list: public papers of every institution, for readers anywhere; private ones stay home.
  const list = ok(await outsider.as("GET", `/research/platform/papers?institution=${a.ctx.institution}`));
  assert.deepStrictEqual(list.map((p) => [p.title, p.fromMyInstitution]), [["Open Rice Paper", false]]);
  assert.strictEqual((await outsider.as("GET", `/research/papers/${closed.id}`)).status, 404);
  assert.strictEqual((await noAccess.as("GET", "/research/platform/papers")).status, 403, "readers only");
  assert.ok(ok(await outsider.as("GET", "/research/platform/institutions")).some((i) => i.code === a.ctx.institution && i.papers === 1));
  assert.strictEqual((await outsider.as("GET", `/research/papers/${open.id}/file`)).status, 200, "and read the file");

  // Likes and ratings: one each per reader; not on one's own paper.
  assert.strictEqual((await rina.as("PUT", `/research/papers/${open.id}/like`)).status, 409);
  assert.strictEqual((await rina.as("PUT", `/research/papers/${open.id}/rating`, { rating: 5 })).status, 409);
  ok(await outsider.as("PUT", `/research/papers/${open.id}/like`));
  let r = ok(await outsider.as("PUT", `/research/papers/${open.id}/like`));
  assert.deepStrictEqual([r.likes, r.likedByMe], [1, true], "liking twice counts once");
  ok(await mitu.as("PUT", `/research/papers/${open.id}/like`));
  assert.strictEqual((await outsider.as("PUT", `/research/papers/${open.id}/rating`, { rating: 7 })).status, 400);
  ok(await outsider.as("PUT", `/research/papers/${open.id}/rating`, { rating: 4 }));
  ok(await mitu.as("PUT", `/research/papers/${open.id}/rating`, { rating: 2 }));
  r = ok(await mitu.as("PUT", `/research/papers/${open.id}/rating`, { rating: 5 }));
  assert.deepStrictEqual([r.likes, r.rating.average, r.rating.count, r.myRating], [2, 4.5, 2, 5], "rating again replaces it");
  r = ok(await outsider.as("DELETE", `/research/papers/${open.id}/like`));
  assert.deepStrictEqual([r.likes, r.likedByMe], [1, false]);
  const seen = ok(await rina.as("GET", `/research/papers/${open.id}`));
  assert.deepStrictEqual([seen.likes, seen.rating.average, seen.likedByMe, seen.myRating], [1, 4.5, false, null]);

  // Comments with replies; names and institutions are shown to signed-in readers.
  assert.strictEqual((await outsider.as("POST", `/research/papers/${open.id}/comments`, { body: "" })).status, 400);
  let thread = ok(await outsider.as("POST", `/research/papers/${open.id}/comments`, { body: "Which rice varieties did you test?" }), 201);
  const question = thread.comments[0];
  assert.deepStrictEqual([question.author.name, question.author.institution, question.author.kind, question.mine], ["Prof. Alam", bName, "Teacher", true]);
  thread = ok(await rina.as("POST", `/research/papers/${open.id}/comments`, { body: "BRRI dhan 47 and 67.", parentId: question.id }), 201);
  assert.deepStrictEqual([thread.comments[0].replies.length, thread.comments[0].replies[0].author.isPaperAuthor], [1, true]);
  const reply = thread.comments[0].replies[0];
  thread = ok(await mitu.as("POST", `/research/papers/${open.id}/comments`, { body: "Thanks!", parentId: reply.id }), 201);
  assert.strictEqual(thread.comments[0].replies.length, 2, "a reply to a reply joins the thread");
  ok(await mitu.as("POST", `/research/papers/${open.id}/comments`, { body: "Buy cheap watches here" }), 201);
  thread = ok(await outsider.as("PUT", `/research/comments/${question.id}`, { body: "Which rice varieties and which districts?" }));
  assert.ok(thread.comments[0].editedAt);
  assert.strictEqual((await mitu.as("PUT", `/research/comments/${question.id}`, { body: "hijack" })).status, 403);
  assert.strictEqual(ok(await rina.as("GET", `/research/papers/${open.id}`)).comments, 4);

  // Moderation by the paper's institution: hide with a reason the writer sees; delete.
  const spam = ok(await coordinator.as("GET", `/research/papers/${open.id}/comments`)).comments.find((c) => c.body.startsWith("Buy"));
  assert.ok(spam.canHide && spam.canDelete);
  assert.strictEqual((await outsider.as("POST", `/research/comments/${spam.id}/hide`, { reason: "x" })).status, 403);
  assert.strictEqual((await coordinator.as("POST", `/research/comments/${spam.id}/hide`, {})).status, 400, "a reason is needed");
  ok(await coordinator.as("POST", `/research/comments/${spam.id}/hide`, { reason: "Advertising" }));
  assert.strictEqual(ok(await outsider.as("GET", `/research/papers/${open.id}/comments`)).comments.some((c) => c.id === spam.id), false);
  const own = ok(await mitu.as("GET", `/research/papers/${open.id}/comments`)).comments.find((c) => c.id === spam.id);
  assert.deepStrictEqual([own.status, own.hiddenReason], ["HIDDEN", "Advertising"]);
  assert.strictEqual(ok(await rina.as("GET", `/research/papers/${open.id}`)).comments, 3, "hidden comments are not counted");
  ok(await coordinator.as("DELETE", `/research/comments/${spam.id}`));
  assert.strictEqual((await rina.as("DELETE", `/research/comments/${spam.id}`)).status, 404, "gone");
  // The paper's author removes a comment on her paper; a reader cannot remove others' comments.
  const thanks = ok(await rina.as("GET", `/research/papers/${open.id}/comments`)).comments[0].replies.find((c) => c.body === "Thanks!");
  ok(await rina.as("DELETE", `/research/comments/${thanks.id}`));
  assert.strictEqual((await outsider.as("DELETE", `/research/comments/${reply.id}`)).status, 403);
  thread = ok(await outsider.as("DELETE", `/research/comments/${question.id}`));
  assert.strictEqual(thread.comments.length, 0, "deleting a comment removes its replies");

  // Blocked from posting: may still read and like, but not comment or rate.
  ok(await coordinator.as("POST", `/research/access/${mitu.id}/block`, { scope: "POST", reason: "Spam" }));
  assert.strictEqual((await mitu.as("POST", `/research/papers/${open.id}/comments`, { body: "again" })).status, 403);
  assert.strictEqual((await mitu.as("PUT", `/research/papers/${open.id}/rating`, { rating: 1 })).status, 403);
  assert.strictEqual(ok(await mitu.as("GET", `/research/papers/${open.id}/comments`)).canComment, false);
  ok(await mitu.as("DELETE", `/research/papers/${open.id}/like`));

  // The public page shows only the counts.
  const page = ok(await anon(`/public/research/p/${tokenOf(open.publicUrl)}`));
  assert.deepStrictEqual([page.likes, page.rating.average, page.comments], [0, 4.5, 0]);
  // Made private: other institutions lose it, reactions and all.
  ok(await rina.as("POST", `/research/papers/${open.id}/visibility`, { visibility: "INTERNAL" }));
  assert.strictEqual((await outsider.as("GET", `/research/papers/${open.id}/comments`)).status, 404);
  assert.strictEqual(ok(await outsider.as("GET", `/research/platform/papers?institution=${a.ctx.institution}`)).length, 0);
}));

test("research calls for collaborators: posting with contacts, who sees them, joining, the poster's team, comments and moderation", live(async () => {
  const a = await institution();
  const b = await institution();
  const rina = await a.person("Rina Das", "STUDENT", "STUDENT");
  const mitu = await a.person("Mitu Akter", "STUDENT", "STUDENT");
  const noRead = await a.person("Sohel Rana", "STUDENT", "STUDENT");
  const coordinator = await a.person("Dr. Karim", "RESEARCH_COORDINATOR");
  const outsider = await b.person("Prof. Alam", "TEACHER", "TEACHER");
  const outsider2 = await b.person("Nadia Islam", "STUDENT", "STUDENT");
  ok(await a.admin("POST", "/research/access/rights", { userIds: [rina.id, mitu.id], read: true, post: true }));
  ok(await b.admin("POST", "/research/access/rights", { userIds: [outsider.id, outsider2.id], read: true }));
  const aName = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [a.ctx.institution])).rows[0].name;
  const bName = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [b.ctx.institution])).rows[0].name;

  // Posting needs research.create; the topic and details are needed; contacts are checked.
  assert.strictEqual((await noRead.as("POST", "/research/calls", { topic: "x", details: "y" })).status, 403);
  assert.strictEqual((await rina.as("POST", "/research/calls", { topic: "Salinity", details: "" })).status, 400);
  assert.strictEqual((await rina.as("POST", "/research/calls", { topic: "Salinity", details: "d", contactEmail: "not-mail" })).status, 400);
  assert.strictEqual((await rina.as("POST", "/research/calls", { topic: "Salinity", details: "d", contactWhatsapp: "12ab" })).status, 400);
  assert.strictEqual((await rina.as("POST", "/research/calls", { topic: "Salinity", details: "d", closesOn: "2020-01-01" })).status, 400);
  const call = ok(await rina.as("POST", "/research/calls", {
    topic: "Salt-tolerant rice in the coastal belt", details: "Field trials in Satkhira over two seasons.", field: "Agronomy",
    lookingFor: "Someone who knows R for the statistics", spots: 1, visibility: "PUBLIC", contactEmail: "Rina@Example.com", contactWhatsapp: "017-1234 5678",
  }), 201);
  assert.deepStrictEqual([call.status, call.open, call.mine, call.contact.email, call.contact.whatsapp, call.poster.name, call.poster.institution],
    ["OPEN", true, true, "rina@example.com", "8801712345678", "Rina Das", aName]);
  const local = ok(await rina.as("POST", "/research/calls", { topic: "Library habits survey", details: "A survey of our students.", contactWhatsapp: "+44 7700 900123" }), 201);
  assert.strictEqual(local.contact.whatsapp, "447700900123");
  assert.strictEqual(ok(await rina.as("GET", "/research/me")).myCalls, 2);

  // Who sees them: the own institution's readers see both; other institutions' readers the public one; no reader access, none.
  assert.deepStrictEqual(ok(await mitu.as("GET", "/research/calls?scope=HERE")).map((c) => c.topic).sort(), ["Library habits survey", "Salt-tolerant rice in the coastal belt"]);
  const theirs = ok(await outsider.as("GET", "/research/calls"));
  assert.deepStrictEqual(theirs.map((c) => [c.topic, c.fromMyInstitution, c.poster.institution, c.contact.whatsapp]), [["Salt-tolerant rice in the coastal belt", false, aName, "8801712345678"]]);
  assert.strictEqual((await outsider.as("GET", `/research/calls/${local.id}`)).status, 404);
  assert.strictEqual((await noRead.as("GET", "/research/calls")).status, 403);
  assert.strictEqual(ok(await rina.as("GET", "/research/calls?scope=MINE")).length, 2);
  assert.strictEqual(ok(await outsider.as("GET", "/research/calls?search=coastal")).length, 1);
  assert.strictEqual(ok(await outsider.as("GET", `/research/calls/${call.id}?view=1`)).views, 1);

  // Joining: with a note; not one's own; the poster sees who asked, with institution, and takes people in.
  assert.strictEqual((await rina.as("PUT", `/research/calls/${call.id}/join`, { note: "me" })).status, 409);
  let seen = ok(await outsider.as("PUT", `/research/calls/${call.id}/join`, { note: "I teach biostatistics and use R daily." }));
  assert.deepStrictEqual([seen.interested, seen.myInterest.status], [1, "PENDING"]);
  ok(await mitu.as("PUT", `/research/calls/${call.id}/join`, {}));
  assert.strictEqual((await mitu.as("GET", `/research/calls/${call.id}/interests`)).status, 403, "only the poster sees the list");
  let people = ok(await rina.as("GET", `/research/calls/${call.id}/interests`));
  assert.deepStrictEqual(people.map((p) => [p.name, p.kindName, p.institution, p.status]), [["Prof. Alam", "Teacher", bName, "PENDING"], ["Mitu Akter", "Student", aName, "PENDING"]]);
  people = ok(await rina.as("POST", `/research/calls/${call.id}/interests/${outsider.id}`, { status: "ACCEPTED" }));
  assert.strictEqual(people[0].status, "ACCEPTED");
  assert.strictEqual((await rina.as("POST", `/research/calls/${call.id}/interests/${mitu.id}`, { status: "ACCEPTED" })).status, 409, "only one place was asked for");
  ok(await rina.as("POST", `/research/calls/${call.id}/interests/${mitu.id}`, { status: "DECLINED" }));
  assert.deepStrictEqual(ok(await outsider.as("GET", `/research/calls/${call.id}`)).myInterest.status, "ACCEPTED");
  assert.deepStrictEqual(ok(await outsider.as("GET", "/research/calls?scope=JOINED")).map((c) => c.id), [call.id]);
  seen = ok(await mitu.as("DELETE", `/research/calls/${call.id}/join`));
  assert.deepStrictEqual([seen.interested, seen.accepted, seen.myInterest], [1, 1, null]);

  // Comments from anywhere the call is seen, with names and institutions; the poster may remove comments on her call.
  let thread = ok(await outsider2.as("POST", `/research/calls/${call.id}/comments`, { body: "Is there funding for travel to Satkhira?" }), 201);
  const question = thread.comments[0];
  assert.deepStrictEqual([question.author.name, question.author.institution], ["Nadia Islam", bName]);
  thread = ok(await rina.as("POST", `/research/calls/${call.id}/comments`, { body: "Yes, the department pays.", parentId: question.id }), 201);
  assert.strictEqual(thread.comments[0].replies[0].author.isPaperAuthor, true);
  ok(await mitu.as("POST", `/research/calls/${call.id}/comments`, { body: "Cheap phones for sale" }), 201);
  const spam = ok(await coordinator.as("GET", `/research/calls/${call.id}/comments`)).comments.find((c) => c.body.startsWith("Cheap"));
  assert.strictEqual((await outsider.as("POST", `/research/call-comments/${spam.id}/hide`, { reason: "x" })).status, 403, "only the call's institution moderates");
  ok(await coordinator.as("POST", `/research/call-comments/${spam.id}/hide`, { reason: "Advertising" }));
  assert.strictEqual(ok(await outsider.as("GET", `/research/calls/${call.id}`)).comments, 2);
  assert.strictEqual(ok(await mitu.as("GET", `/research/calls/${call.id}/comments`)).comments.find((c) => c.id === spam.id).hiddenReason, "Advertising");
  ok(await coordinator.as("DELETE", `/research/call-comments/${spam.id}`));
  const answer = ok(await rina.as("GET", `/research/calls/${call.id}/comments`)).comments[0];
  assert.strictEqual(answer.canDelete, true, "the poster may remove comments on her call");
  assert.strictEqual(ok(await outsider.as("GET", `/research/calls/${call.id}/comments`)).comments[0].canDelete, false);

  // Closing: no new people join; the poster opens it again. A past last date closes it by itself.
  ok(await rina.as("POST", `/research/calls/${call.id}/status`, { status: "CLOSED" }));
  assert.strictEqual((await mitu.as("PUT", `/research/calls/${call.id}/join`, {})).status, 409);
  assert.deepStrictEqual(ok(await outsider.as("GET", "/research/calls?status=OPEN")).length, 0);
  ok(await rina.as("POST", `/research/calls/${call.id}/status`, { status: "OPEN" }));
  await postgresService.query("UPDATE research_calls SET closes_on = '2020-01-01' WHERE id = $1", [local.id]);
  const expired = ok(await mitu.as("GET", `/research/calls/${local.id}`));
  assert.deepStrictEqual([expired.status, expired.open], ["EXPIRED", false]);
  assert.strictEqual((await rina.as("POST", `/research/calls/${local.id}/status`, { status: "OPEN" })).status, 409, "change the date first");
  assert.strictEqual((await mitu.as("PUT", `/research/calls/${call.id}`, { topic: "mine now" })).status, 404, "only the poster edits");
  ok(await rina.as("PUT", `/research/calls/${local.id}`, { closesOn: "" }));
  assert.strictEqual(ok(await mitu.as("GET", `/research/calls/${local.id}`)).open, true);

  // Blocks: posting blocked stops posting, joining and commenting; reading blocked hides others' calls.
  ok(await coordinator.as("POST", `/research/access/${mitu.id}/block`, { scope: "POST", reason: "Spam" }));
  assert.strictEqual((await mitu.as("POST", "/research/calls", { topic: "t", details: "d" })).status, 403);
  assert.strictEqual((await mitu.as("PUT", `/research/calls/${call.id}/join`, {})).status, 403);
  assert.strictEqual((await mitu.as("POST", `/research/calls/${call.id}/comments`, { body: "hi" })).status, 403);
  ok(await coordinator.as("POST", `/research/access/${mitu.id}/block`, { scope: "READ", reason: "Spam" }));
  assert.strictEqual((await mitu.as("GET", "/research/calls")).status, 403);

  // The poster's institution hides or deletes the call; other institutions cannot.
  assert.strictEqual((await outsider.as("POST", `/research/calls/${call.id}/block`, { reason: "x" })).status, 403);
  ok(await coordinator.as("POST", `/research/calls/${call.id}/block`, { reason: "Asks for money" }));
  assert.strictEqual((await outsider.as("GET", `/research/calls/${call.id}`)).status, 404);
  const hidden = ok(await rina.as("GET", `/research/calls/${call.id}`));
  assert.deepStrictEqual([hidden.blocked, hidden.blockReason], [true, "Asks for money"]);
  assert.deepStrictEqual(ok(await coordinator.as("GET", "/research/calls?status=HIDDEN")).map((c) => c.id), [call.id]);
  assert.strictEqual((await coordinator.as("DELETE", `/research/calls/${call.id}`)).status, 400, "a reason is needed");
  ok(await coordinator.as("DELETE", `/research/calls/${call.id}?reason=${encodeURIComponent("Not research")}`));
  assert.strictEqual((await rina.as("GET", `/research/calls/${call.id}`)).status, 404);
  const log = (await postgresService.query("SELECT summary FROM erp_audit_log WHERE institution_id = $1 AND action LIKE 'research.call%' ORDER BY created_at", [a.ctx.institution])).rows;
  assert.ok(log.some((row) => row.summary.includes("Not research")));
  ok(await rina.as("DELETE", `/research/calls/${local.id}`));
  assert.strictEqual(ok(await rina.as("GET", "/research/me")).myCalls, 0);
}));
