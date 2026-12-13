const assert = require("node:assert");
const test = require("node:test");
const { publishResults, tenant, ok, request, school, studentLogin, teacherLogin, today, shift, live, postgresService } = require("./module-helpers").startModuleTests();
const { code128 } = require("../dist/modules/idcard/code128");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("campuses and faculties hold departments, sections and course order", async (t) => {
  if (!live(t)) return;
  const c = tenant(), make = async (path, body) => ok(await c.call("POST", `/academics/${path}`, body), 201);
  const made = await school(c);
  const main = await make("campuses", { code: "MAIN", name: "Main Campus", address: "Road 1, Dhaka", phone: "01700000000", lat: 23.8103, lng: 90.4125 });
  assert.equal(main.isMain, true, "the first campus is the main one");
  const city = await make("campuses", { code: "CITY", name: "City Campus" });
  assert.equal(city.isMain, false);
  assert.equal((await c.call("POST", "/academics/campuses", { code: "X", name: "X", lat: 23 })).status, 400, "half a place is refused");
  assert.equal((await c.call("POST", "/academics/campuses", { code: "X", name: "X", lat: 93, lng: 20 })).status, 400);
  assert.equal((await c.call("POST", "/academics/campuses", { code: "city", name: "Again" })).status, 409);
  const faculty = await make("faculties", { code: "SCI", name: "Science", deanId: made.teachers[0].id });
  assert.equal(faculty.deanName, "Rafiq Ahmed");

  const dept = ok(await c.call("PUT", `/academics/departments/${made.dept.id}`, { facultyId: faculty.id, campusId: main.id }));
  assert.deepEqual([dept.facultyName, dept.campusName, dept.name], ["Science", "Main Campus", "Computer Science"]);
  let campuses = ok(await c.call("GET", "/academics/campuses"));
  assert.deepEqual(campuses.map((row) => [row.code, row.departments, row.sections, row.students]), [["MAIN", 1, 1, 2], ["CITY", 0, 0, 0]]);
  const section = ok(await c.call("PUT", `/academics/sections/${made.section.id}`, { campusId: city.id, shift: "EVENING" }));
  assert.deepEqual([section.campusName, section.shift], ["City Campus", "EVENING"]);
  assert.equal(ok(await c.call("PUT", `/academics/sections/${made.section.id}`, { shift: null })).shift, "");
  campuses = ok(await c.call("GET", "/academics/campuses"));
  assert.deepEqual(campuses.map((row) => [row.code, row.students]), [["MAIN", 0], ["CITY", 2]], "a section counts where it is taught");
  assert.deepEqual(ok(await c.call("GET", "/academics/faculties")).map((row) => [row.departments, row.programs, row.teachers, row.students]), [[1, 1, 2, 2]]);

  assert.match((await c.call("DELETE", `/academics/faculties/${faculty.id}`)).error, /Departments belong to this faculty/);
  assert.match((await c.call("DELETE", `/academics/campuses/${main.id}`)).error, /Departments are at this campus/);
  assert.equal(ok(await c.call("PUT", `/academics/campuses/${city.id}`, { isMain: true })).isMain, true);
  assert.deepEqual(ok(await c.call("GET", "/academics/campuses")).filter((row) => row.isMain).map((row) => row.code), ["CITY"], "only one main campus");
  assert.equal((await c.call("PUT", `/academics/campuses/${city.id}`, { status: "INACTIVE" })).status, 409);

  const [one, two] = made.courses;
  assert.equal(ok(await c.call("PUT", `/academics/courses/${two.id}`, { prerequisiteId: one.id, outcome: "Can explain motion." })).prerequisiteCode, one.code);
  assert.match((await c.call("PUT", `/academics/courses/${one.id}`, { prerequisiteId: two.id })).error, /each need the other/);
  // Another institution's campus cannot be used.
  const other = tenant(), theirs = ok(await other.call("POST", "/academics/campuses", { code: "A", name: "A" }), 201);
  assert.equal((await c.call("PUT", `/academics/departments/${made.dept.id}`, { campusId: theirs.id })).status, 400);
  const report = ok(await c.call("POST", "/reports/run", { spec: { dataset: "departments", columns: ["name", "faculty", "campus"] } }));
  assert.ok(JSON.stringify(report).includes("Science"));
});

test("student ID cards: design, issue, print, hand over, lose, check and scan", async (t) => {
  if (!live(t)) return;
  const c = tenant(), { students, section } = await school(c, ["Amin", "Bina", "Chaya"]), [amin, bina] = students;
  ok(await c.call("POST", "/academics/campuses", { code: "MAIN", name: "Main Campus", address: "Road 1, Dhaka", phone: "01700000000" }), 201);
  const design = { layout: "PORTRAIT", colour: "#1E3A8A", showQr: true, showBarcode: true, showBlood: false, showGuardian: false, backText: "", signerName: "Rafiq Ahmed", signerTitle: "Registrar", validMonths: 12 };
  assert.match((await c.call("PUT", "/id-cards/design", { ...design, colour: "#ffee00" })).error, /darker/);
  assert.equal(ok(await c.call("PUT", "/id-cards/design", design)).layout, "PORTRAIT");
  ok(await c.call("POST", `/students/${amin.id}/documents`, { documentType: "STUDENT_PHOTO", fileName: "a.png", contentBase64: PNG }), 201);

  const first = ok(await c.call("POST", "/id-cards/issue", { studentIds: students.map((row) => row.id) }), 201);
  assert.equal(first.issued, 3);
  assert.deepEqual(ok(await c.call("POST", "/id-cards/issue", { studentIds: [amin.id] }), 201), { issued: 0, cardIds: [], kept: [amin.studentNo] }, "a good card is kept");
  let list = ok(await c.call("GET", `/id-cards?sectionId=${section.id}`));
  assert.deepEqual([list.counts.READY, list.counts.NONE, list.students.length], [3, 0, 3]);
  assert.deepEqual(list.students.map((row) => row.hasPhoto), [true, false, false]);
  const cardOf = (who) => list.students.find((row) => row.id === who.id).card, card = cardOf(amin);
  assert.equal(card.validUntil.slice(0, 7), shift(today(), 366).slice(0, 7));

  const face = ok(await c.call("POST", "/id-cards/print", { ids: [card.id], preview: true }));
  assert.match(face.cards[0].photo, /^data:image\/png;base64,/);
  assert.match(face.cards[0].qr, /<svg/);
  assert.equal(face.cards[0].barcode, code128(amin.studentNo));
  assert.match(face.design.backText, /Road 1, Dhaka\. Phone: 01700000000/);
  assert.equal(ok(await c.call("GET", "/id-cards")).students[0].card.printedAt, null, "a preview is not a print");
  ok(await c.call("POST", "/id-cards/print", { ids: [card.id] }));
  assert.ok(ok(await c.call("GET", "/id-cards")).students[0].card.printedAt);
  ok(await c.call("POST", `/id-cards/${card.id}/hand-over`, {}));
  assert.equal((await c.call("POST", `/id-cards/${card.id}/hand-over`, {})).status, 409);
  assert.deepEqual(ok(await c.call("GET", "/id-cards?state=GOOD")).students.map((row) => row.name), ["Amin"]);

  // Anyone may check; a card that is not good tells nothing about the student.
  const tokenOf = async (id) => (await postgresService.query("SELECT token FROM idc_cards WHERE id = $1", [id])).rows[0].token, token = await tokenOf(card.id);
  const good = ok(await request("GET", `/public/id-cards/${token.toLowerCase()}`));
  assert.deepEqual([good.result, good.name, good.studentNo], ["VALID", "Amin", amin.studentNo]);
  assert.equal((await request("GET", "/public/id-cards/NOTACARD")).status, 404);

  // The library desk knows the card by its chip and by its QR link.
  ok(await c.call("PUT", `/id-cards/${card.id}/chip`, { chipNo: "04A1B2C3" }));
  assert.match((await c.call("PUT", `/id-cards/${cardOf(bina).id}/chip`, { chipNo: "04A1B2C3" })).error, /already has this chip/);
  for (const code of ["04A1B2C3", `http://localhost:3000/card/${token}`]) assert.equal(ok(await c.call("POST", "/library/scan", { code })).message, `Amin (${amin.studentNo})`, code);

  // The student reports it lost; the office makes another.
  const asStudent = await studentLogin(c, amin);
  assert.equal(ok(await asStudent("GET", "/portal/id-card")).cards[0].studentNo, amin.studentNo);
  assert.equal((await asStudent("GET", "/id-cards")).status, 403);
  ok(await asStudent("POST", "/portal/id-card/lost", {}));
  const lost = ok(await request("GET", `/public/id-cards/${token}`));
  assert.deepEqual([lost.result, lost.name, lost.phone], ["LOST", undefined, "01700000000"]);
  assert.equal(ok(await c.call("POST", "/library/scan", { code: "04A1B2C3" })).result, "UNKNOWN");
  assert.equal((await c.call("POST", "/id-cards/print", { ids: [card.id] })).status, 409);
  assert.deepEqual(ok(await c.call("GET", "/id-cards?state=LOST")).students.map((row) => row.name), ["Amin"]);
  ok(await c.call("POST", "/id-cards/issue", { studentIds: [amin.id] }), 201);
  assert.deepEqual(ok(await c.call("GET", `/id-cards/students/${amin.id}`)).map((row) => [row.copyNo, row.status]), [[2, "ISSUED"], [1, "LOST"]]);
  ok(await c.call("POST", "/id-cards/issue", { studentIds: [bina.id], replace: true, note: "Name corrected" }), 201);
  list = ok(await c.call("GET", "/id-cards"));
  assert.equal(cardOf(bina).copyNo, 2);

  // An approved request is finished when the new card is handed over.
  ok(await asStudent("POST", "/portal/requests", { kind: "ID_CARD", answers: { reason: "Details changed" } }), 201);
  await postgresService.query("UPDATE student_requests SET status = 'APPROVED' WHERE institution_id = $1", [c.institution]);
  await postgresService.query("UPDATE idc_cards SET handed_at = NOW(), valid_until = $2 WHERE student_id = $1 AND status = 'ISSUED'", [amin.id, shift(today(), -1)]);
  list = ok(await c.call("GET", "/id-cards?state=ASKED"));
  assert.deepEqual([list.counts.ASKED, list.students.map((row) => [row.name, row.asked, row.state])], [1, [["Amin", "Details changed", "EXPIRED"]]]);
  const again = ok(await c.call("POST", "/id-cards/issue", { studentIds: [amin.id], replace: true }), 201);
  ok(await c.call("POST", `/id-cards/${again.cardIds[0]}/hand-over`, {}));
  assert.equal((await postgresService.query("SELECT status FROM student_requests WHERE institution_id = $1", [c.institution])).rows[0].status, "COMPLETED");
  assert.equal((await tenant().call("POST", "/id-cards/print", { ids: again.cardIds })).status, 404, "another institution");
});

test("teachers' workload and students' feedback without names", async (t) => {
  if (!live(t)) return;
  const c = tenant(), names = ["Amin", "Bina", "Chaya", "Dipu", "Esha", "Farid"], made = await school(c, names), [klass, small] = made.classes;
  ok(await c.call("PUT", `/schedule/routine/sections/${made.section.id}`, { slots: [{ weekday: 0, startsAt: "09:00", endsAt: "10:30", classId: klass.id, room: "101" }, { weekday: 2, startsAt: "09:00", endsAt: "10:30", classId: klass.id, room: "101" }] }));
  ok(await c.call("POST", "/exams", { sessionId: made.session.id, name: "Midterm", weight: 40, defaultMaxMarks: 50, startsOn: shift(today(), -12), endsOn: shift(today(), -10) }), 201);
  let work = ok(await c.call("GET", "/teacher-work"));
  const rafiq = () => work.teachers.find((row) => row.name === "Rafiq Ahmed");
  assert.deepEqual([rafiq().classes, rafiq().credits, rafiq().hours, rafiq().days, rafiq().students, rafiq().papersWaiting, rafiq().marksMissing, rafiq().state], [1, 3, 3, 2, 6, 1, 6, "FINE"]);
  assert.equal((await c.call("PUT", "/teacher-work/limits", { maxHours: 0, maxCredits: 2 })).status, 400);
  ok(await c.call("PUT", "/teacher-work/limits", { maxHours: 2.5, maxCredits: 18 }));
  work = ok(await c.call("GET", "/teacher-work"));
  assert.equal(rafiq().state, "OVER");
  const one = ok(await c.call("GET", `/teacher-work/${rafiq().id}`));
  assert.deepEqual([one.slots.length, one.slots[0].startsAt, one.papers[0].days, one.papers[0].missing], [2, "09:00", 10, 6]);
  assert.equal((await tenant().call("GET", `/teacher-work/${rafiq().id}`)).status, 404);

  const round = ok(await c.call("POST", "/teacher-feedback", { name: "Mid-term feedback", sessionId: made.session.id, closesOn: shift(today(), 5) }), 201);
  assert.deepEqual([round.asked, round.answered, round.isOpen], [12, 0, true]);
  assert.equal((await c.call("POST", "/teacher-feedback", { name: "x", sessionId: made.session.id, closesOn: shift(today(), -1) })).status, 400);
  const answer = (classId, value, words = "") => ({ roundId: round.id, classId, ratings: { q1: value, q2: value, q3: value, q4: value }, texts: { q5: words } });
  const logins = [];
  for (const student of made.students) logins.push(await studentLogin(c, student));
  const waiting = ok(await logins[0]("GET", "/portal/feedback"));
  assert.deepEqual([waiting.length, waiting[0].hasAnswered, waiting[0].teacher], [2, false, "Rafiq Ahmed"]);
  assert.match((await logins[0]("POST", "/portal/feedback", { ...answer(klass.id, 4), ratings: { q1: 4 } })).error, /Choose 1 to 5/);
  for (const [index, call] of logins.entries()) ok(await call("POST", "/portal/feedback", answer(klass.id, index === 5 ? 2 : 4, index === 0 ? "The examples help." : index === 1 ? "A rude word" : "")), 201);
  assert.equal((await logins[0]("POST", "/portal/feedback", answer(klass.id, 1))).status, 409, "once only");
  for (const call of logins.slice(0, 2)) ok(await call("POST", "/portal/feedback", answer(small.id, 1)), 201);
  // The paper says nothing about who wrote it.
  assert.deepEqual((await postgresService.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'tch_feedback_papers' ORDER BY 1")).rows.map((row) => row.column_name), ["class_id", "id", "is_hidden", "ratings", "round_id", "teacher_id", "texts"]);

  let seen = ok(await c.call("GET", `/teacher-feedback/${round.id}`));
  assert.deepEqual([seen.overall, seen.classes.map((row) => [row.answered, row.average])], [null, [[2, null], [6, null]]], "only the count while it is open");
  assert.equal((await c.call("GET", `/teacher-feedback/${round.id}/classes/${klass.id}`)).status, 409);
  assert.equal((await c.call("POST", `/teacher-feedback/${round.id}/share`, {})).status, 409);
  ok(await c.call("POST", `/teacher-feedback/${round.id}/close`, {}));
  assert.equal((await logins[2]("POST", "/portal/feedback", answer(small.id, 5))).status, 409);
  seen = ok(await c.call("GET", `/teacher-feedback/${round.id}`));
  assert.deepEqual(seen.classes.map((row) => [row.answered, row.average, row.isShown]), [[2, null, false], [6, 3.67, true]]);
  assert.equal((await c.call("GET", `/teacher-feedback/${round.id}/classes/${small.id}`)).status, 409, "too few to show");
  const result = ok(await c.call("GET", `/teacher-feedback/${round.id}/classes/${klass.id}`));
  assert.deepEqual(result.ratings[0].counts, [0, 1, 0, 5, 0]);
  const rude = result.comments[0].answers.find((item) => item.text === "A rude word");
  ok(await c.call("POST", `/teacher-feedback/${round.id}/comments/${rude.paperId}`, { hidden: true }));

  const asTeacher = await teacherLogin(c, made.teachers[0]);
  assert.equal((await asTeacher("GET", `/teacher-feedback/${round.id}`)).status, 403);
  assert.deepEqual(ok(await asTeacher("GET", "/teacher-work/mine")).feedback, [], "not shared yet");
  ok(await c.call("POST", `/teacher-feedback/${round.id}/share`, {}));
  const mine = ok(await asTeacher("GET", "/teacher-work/mine"));
  assert.equal(mine.load.teacher.hours, 3);
  assert.deepEqual([mine.feedback[0].classes.length, mine.feedback[0].classes[0].average, mine.feedback[0].overall, mine.feedback[0].classes[0].comments[0].answers], [1, 3.67, null, [{ text: "The examples help." }]]);
  const other = ok(await (await teacherLogin(c, made.teachers[1]))("GET", "/teacher-work/mine"));
  assert.deepEqual(other.feedback[0].classes.map((row) => [row.isShown, row.average]), [[false, undefined]]);
});

test("student analytics: together, one student, and a teacher's own students", async (t) => {
  if (!live(t)) return;
  const c = tenant(), made = await school(c, ["Amin", "Bina"]), [amin, bina] = made.students;
  ok(await c.call("POST", `/attendance/classes/${made.classes[0].id}`, { heldOn: today(), slot: "1", marks: [{ studentId: amin.id, status: "PRESENT" }, { studentId: bina.id, status: "ABSENT" }] }));
  await publishResults(c, made, [[85, 30], [72, 65]]);
  const all = ok(await c.call("GET", "/student-analytics"));
  assert.deepEqual([all.scope, all.totals.students, all.totals.withResults, all.totals.attendance, all.weeks.length, all.weeks[0].percent], ["ALL", 2, 2, 50, 1, 50]);
  assert.equal(all.spread.reduce((sum, row) => sum + row.n, 0), 2);
  assert.deepEqual(all.students.map((row) => [row.name, row.attendance, row.failed]), [["Amin", 100, 0], ["Bina", 0, 1]]);
  const one = ok(await c.call("GET", `/student-analytics/${bina.id}`));
  assert.deepEqual([one.terms.length, one.courses.length, one.months[0].percent, one.failed], [1, 2, 0, 1]);
  assert.ok(one.weak.some((row) => row.percent === 30 && row.kind === "EXAM"));
  // A teacher without a class sees nobody; their own class's students only otherwise.
  const dept = made.dept.id, spare = ok(await c.call("POST", "/teachers", { employeeNo: `T9${made.x}`, fullName: "Spare Person", email: `z${made.x}@example.com`, departmentId: dept }), 201);
  const idle = await teacherLogin(c, spare), busy = await teacherLogin(c, made.teachers[0]);
  assert.equal(ok(await idle("GET", "/student-analytics")).totals.students, 0);
  assert.equal((await idle("GET", `/student-analytics/${amin.id}`)).status, 404);
  assert.deepEqual([ok(await busy("GET", "/student-analytics")).scope, ok(await busy("GET", "/student-analytics")).totals.students], ["MY_CLASSES", 2]);
});
