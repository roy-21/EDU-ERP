import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { date, fail, inTx, one, text, whole } from "../academics/academics.common";
import { newId } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { hm, time } from "./timetable.service";

// Halls, and who sits where. Students of different papers are mixed, so that neighbours write
// different papers wherever that is possible.

const roomFromRow = (row: any) => ({ id: row.id, name: row.name, building: row.building, rows: row.row_count, columns: row.column_count, seats: row.row_count * row.column_count, isActive: row.is_active });

type Person = { studentId: string; assessmentId: string };
type Room = { id: string; rows: number; columns: number };
export type Seat = Person & { roomId: string; row: number; column: number };

// Takes, seat by seat, someone from the largest paper left that none of the neighbours (left and in front) write.
export const placeStudents = (papers: Person[][], rooms: Room[], spaced: boolean): { seats: Seat[]; left: number; sameBeside: number } => {
  const queues = papers.map((people) => [...people]);
  const seats: Seat[] = [];
  let sameBeside = 0;
  for (const room of rooms) {
    const grid: (string | undefined)[][] = Array.from({ length: room.rows + 1 }, () => []);
    for (let column = 1; column <= room.columns; column += 1) {
      for (let row = 1; row <= room.rows; row += 1) {
        if (spaced && (row + column) % 2) continue;
        const beside = [grid[row][column - 1], grid[row - 1][column]].filter(Boolean);
        const waiting = queues.filter((queue) => queue.length).sort((a, b) => b.length - a.length);
        if (!waiting.length) return { seats, left: 0, sameBeside };
        const queue = waiting.find((item) => !beside.includes(item[0].assessmentId)) || waiting[0];
        if (beside.includes(queue[0].assessmentId)) sameBeside += 1;
        const person = queue.shift() as Person;
        grid[row][column] = person.assessmentId;
        seats.push({ ...person, roomId: room.id, row, column });
      }
    }
  }
  return { seats, left: queues.reduce((sum, queue) => sum + queue.length, 0), sameBeside };
};

const sittingOf = (body: any) => ({ day: date(body?.date, "Date", true) as string, startsAt: time(body?.startsAt, "Start") });
// Rooms another sitting uses during [from, to) that day.
const busyRooms = async (db: PoolClient | typeof postgresService, institutionId: string, examId: string, day: string, startsAt: string, endsAt: string) =>
  new Set((await db.query(
    `SELECT DISTINCT x.room_id FROM exam_seats x JOIN acad_assessments a ON a.id = x.assessment_id
     WHERE x.institution_id = $1 AND x.exam_date = $3 AND NOT (x.exam_id = $2 AND x.starts_at = $4) AND a.starts_at < $5 AND a.ends_at > $4`,
    [institutionId, examId, day, startsAt, endsAt])).rows.map((row: any) => row.room_id as string));

export const roomsService = {
  async list(institutionId: string) {
    return (await postgresService.query("SELECT * FROM exam_rooms WHERE institution_id = $1 ORDER BY is_active DESC, building, name", [institutionId])).rows.map(roomFromRow);
  },
  async save(actor: Actor, id: string | null, body: any) {
    const values = [text(body?.name, "Room name", 60, true), text(body?.building, "Building", 100), whole(body?.rows, "Rows", 1, 40), whole(body?.columns, "Seats in a row", 1, 30), body?.isActive !== false];
    await inTx(async (tx) => {
      const twin = await tx.query("SELECT 1 FROM exam_rooms WHERE institution_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3", [actor.institutionId, values[0], id || ""]);
      if (twin.rows[0]) fail(409, "A room with this name already exists.");
      if (id) {
        const { rows } = await tx.query("SELECT * FROM exam_rooms WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
        if (!rows[0]) fail(404, "Room not found.");
        const { rows: top } = await tx.query("SELECT MAX(row_no) AS r, MAX(column_no) AS c FROM exam_seats WHERE room_id = $1 AND exam_date >= CURRENT_DATE", [id]);
        if (Number(top[0].r || 0) > Number(values[2]) || Number(top[0].c || 0) > Number(values[3])) fail(409, "Coming exams use seats this would remove. Make their seat plans again first.");
        await tx.query("UPDATE exam_rooms SET name = $2, building = $3, row_count = $4, column_count = $5, is_active = $6 WHERE id = $1", [id, ...values]);
      } else await tx.query("INSERT INTO exam_rooms (id, institution_id, name, building, row_count, column_count, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7)", [newId(), actor.institutionId, ...values]);
      await audit(tx, actor, id ? "Updated" : "Created", "Exam Room", id || "", `${id ? "Changed" : "Added"} exam room ${values[0]}.`);
    });
    return this.list(actor.institutionId);
  },
  async remove(actor: Actor, id: string) {
    await inTx(async (tx) => {
      if ((await tx.query("SELECT 1 FROM exam_seats WHERE room_id = $1 LIMIT 1", [id])).rows[0]) fail(409, "Seat plans use this room. Switch it off instead.");
      await tx.query("DELETE FROM exam_invigilators WHERE room_id IN (SELECT id FROM exam_rooms WHERE id = $1 AND institution_id = $2)", [id, actor.institutionId]);
      const { rows } = await tx.query("DELETE FROM exam_rooms WHERE institution_id = $1 AND id = $2 RETURNING name", [actor.institutionId, id]);
      if (!rows[0]) fail(404, "Room not found.");
      await audit(tx, actor, "Deleted", "Exam Room", id, `Deleted exam room ${rows[0].name}.`);
    });
    return this.list(actor.institutionId);
  },
};

export const seatingService = {
  // The sittings of an exam, from its timetable.
  async sittings(institutionId: string, examId: string) {
    const exam = await one("SELECT id, name, seats_published_at FROM acad_exams WHERE institution_id = $1 AND id = $2", [institutionId, examId], "Exam not found.");
    const { rows } = await postgresService.query(
      `SELECT a.exam_date, a.starts_at, MAX(a.ends_at) AS ends_at, ARRAY_AGG(DISTINCT c.code ORDER BY c.code) AS courses,
         SUM((SELECT COUNT(*) FROM acad_students st WHERE st.section_id = k.section_id AND st.status = 'ACTIVE'))::int AS students,
         (SELECT COUNT(*)::int FROM exam_seats x WHERE x.exam_id = $1 AND x.exam_date = a.exam_date AND x.starts_at = a.starts_at) AS seated
       FROM acad_assessments a JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id
       WHERE a.exam_id = $1 AND a.exam_date IS NOT NULL AND a.starts_at IS NOT NULL GROUP BY a.exam_date, a.starts_at ORDER BY 1, 2`, [examId]);
    return {
      exam: { id: exam.id, name: exam.name, seatsPublishedAt: exam.seats_published_at },
      sittings: rows.map((row: any) => ({ date: row.exam_date, startsAt: hm(row.starts_at), endsAt: hm(row.ends_at), courses: row.courses, students: row.students, seated: row.seated })),
    };
  },

  async plan(institutionId: string, examId: string, query: any) {
    const { day, startsAt } = sittingOf(query);
    await one("SELECT id FROM acad_exams WHERE institution_id = $1 AND id = $2", [institutionId, examId], "Exam not found.");
    const key = [examId, day, startsAt];
    const [{ rows: seats }, { rows: watchers }, rooms] = await Promise.all([
      postgresService.query(
        `SELECT x.room_id, x.row_no, x.column_no, st.student_no, st.full_name, c.code, x.assessment_id FROM exam_seats x JOIN acad_students st ON st.id = x.student_id
         JOIN acad_assessments a ON a.id = x.assessment_id JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id
         WHERE x.exam_id = $1 AND x.exam_date = $2 AND x.starts_at = $3 ORDER BY x.column_no, x.row_no`, key),
      postgresService.query("SELECT i.room_id, t.id, t.full_name FROM exam_invigilators i JOIN acad_teachers t ON t.id = i.teacher_id WHERE i.exam_id = $1 AND i.exam_date = $2 AND i.starts_at = $3 ORDER BY t.full_name", key),
      roomsService.list(institutionId),
    ]);
    const { rows: [times] } = await postgresService.query("SELECT MAX(ends_at) AS ends_at FROM acad_assessments WHERE exam_id = $1 AND exam_date = $2 AND starts_at = $3", key);
    const busy = times?.ends_at ? await busyRooms(postgresService, institutionId, examId, day, startsAt, times.ends_at) : new Set<string>();
    return {
      rooms: rooms.filter((room: any) => room.isActive || seats.some((seat: any) => seat.room_id === room.id)).map((room: any) => ({
        ...room, busy: busy.has(room.id),
        taken: seats.filter((seat: any) => seat.room_id === room.id).map((seat: any) => ({ row: seat.row_no, column: seat.column_no, studentNo: seat.student_no, fullName: seat.full_name, courseCode: seat.code })),
        invigilators: watchers.filter((item: any) => item.room_id === room.id).map((item: any) => ({ id: item.id, name: item.full_name })),
      })),
    };
  },

  // Makes the plan of one sitting anew, in the rooms chosen and in their order.
  async make(actor: Actor, examId: string, body: any) {
    const { day, startsAt } = sittingOf(body);
    const roomIds: string[] = Array.isArray(body?.roomIds) ? [...new Set<string>(body.roomIds.map(String))] : [];
    if (!roomIds.length) fail(400, "Choose at least one room.");
    const result = await inTx(async (tx) => {
      // One plan at a time in an institution: two exams must not take the same room.
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`exam-seats|${actor.institutionId}`]);
      const { rows: [exam] } = await tx.query("SELECT * FROM acad_exams WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, examId]);
      if (!exam) fail(404, "Exam not found.");
      const { rows: papers } = await tx.query("SELECT a.id, a.ends_at, k.section_id FROM acad_assessments a JOIN acad_classes k ON k.id = a.class_id WHERE a.exam_id = $1 AND a.exam_date = $2 AND a.starts_at = $3 ORDER BY a.id", [examId, day, startsAt]);
      if (!papers.length) fail(409, "No paper is written at that time.");
      const endsAt = papers.map((paper: any) => paper.ends_at as string).sort().pop() as string;
      const { rows: found } = await tx.query("SELECT * FROM exam_rooms WHERE institution_id = $1 AND id = ANY($2) AND is_active", [actor.institutionId, roomIds]);
      if (found.length !== roomIds.length) fail(400, "A chosen room does not exist or is switched off.");
      const busy = await busyRooms(tx, actor.institutionId, examId, day, startsAt, endsAt);
      const clash = found.find((room: any) => busy.has(room.id));
      if (clash) fail(409, `${clash.name} is used by another exam at that time.`);
      const people: Person[][] = [];
      for (const paper of papers) {
        const { rows } = await tx.query("SELECT id FROM acad_students WHERE section_id = $1 AND status = 'ACTIVE' ORDER BY student_no", [paper.section_id]);
        people.push(rows.map((row: any) => ({ studentId: row.id, assessmentId: paper.id })));
      }
      const total = people.reduce((sum, list) => sum + list.length, 0);
      if (!total) fail(409, "Nobody writes a paper at that time.");
      const rooms = roomIds.map((id) => found.find((room: any) => room.id === id)).map((room: any) => ({ id: room.id, rows: room.row_count, columns: room.column_count }));
      const placed = placeStudents(people, rooms, body?.spaced === true);
      if (placed.left) fail(409, `These rooms are too small: ${placed.left} of ${total} students have no seat. Choose more rooms${body?.spaced === true ? ", or do not leave seats empty" : ""}.`);
      await tx.query("DELETE FROM exam_seats WHERE exam_id = $1 AND exam_date = $2 AND starts_at = $3", [examId, day, startsAt]);
      await tx.query(
        `INSERT INTO exam_seats (id, institution_id, exam_id, exam_date, starts_at, assessment_id, student_id, room_id, row_no, column_no)
         SELECT gen_random_uuid()::text, $1, $2, $3, $4, x.a, x.s, x.r, x.n, x.c FROM UNNEST($5::text[], $6::text[], $7::text[], $8::int[], $9::int[]) AS x(a, s, r, n, c)`,
        [actor.institutionId, examId, day, startsAt, placed.seats.map((s) => s.assessmentId), placed.seats.map((s) => s.studentId), placed.seats.map((s) => s.roomId), placed.seats.map((s) => s.row), placed.seats.map((s) => s.column)]);
      await tx.query("DELETE FROM exam_invigilators WHERE exam_id = $1 AND exam_date = $2 AND starts_at = $3 AND room_id <> ALL($4)", [examId, day, startsAt, [...new Set(placed.seats.map((seat) => seat.roomId))]]);
      await audit(tx, actor, "Seat Plan", "Exam", examId, `Placed ${total} student(s) for ${exam.name} on ${day} at ${startsAt}.`);
      return { placed: total, sameBeside: placed.sameBeside };
    });
    return { ...result, ...(await this.plan(actor.institutionId, examId, { date: day, startsAt })) };
  },

  async setInvigilators(actor: Actor, examId: string, body: any) {
    const { day, startsAt } = sittingOf(body);
    const teacherIds: string[] = Array.isArray(body?.teacherIds) ? [...new Set<string>(body.teacherIds.map(String))] : fail(400, "Send the teachers as a list.");
    await inTx(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`exam-seats|${actor.institutionId}`]);
      const { rows: [seat] } = await tx.query(
        `SELECT r.name, MAX(a.ends_at) AS ends_at FROM exam_seats x JOIN exam_rooms r ON r.id = x.room_id JOIN acad_assessments a ON a.id = x.assessment_id
         WHERE x.institution_id = $1 AND x.exam_id = $2 AND x.exam_date = $3 AND x.starts_at = $4 AND x.room_id = $5 GROUP BY r.name`, [actor.institutionId, examId, day, startsAt, String(body?.roomId || "")]);
      if (!seat) fail(409, "Nobody sits in that room at that time.");
      const { rows: teachers } = await tx.query("SELECT id, full_name FROM acad_teachers WHERE institution_id = $1 AND id = ANY($2) AND status = 'ACTIVE'", [actor.institutionId, teacherIds]);
      if (teachers.length !== teacherIds.length) fail(400, "A chosen teacher does not exist or is not active.");
      // In another room at an overlapping time, in this exam or another.
      const { rows: [taken] } = await tx.query(
        `SELECT t.full_name, r.name FROM exam_invigilators i JOIN acad_teachers t ON t.id = i.teacher_id JOIN exam_rooms r ON r.id = i.room_id
         WHERE i.teacher_id = ANY($1) AND i.exam_date = $2 AND NOT (i.exam_id = $3 AND i.starts_at = $4 AND i.room_id = $5) AND i.starts_at < $6
           AND EXISTS (SELECT 1 FROM acad_assessments a WHERE a.exam_id = i.exam_id AND a.exam_date = i.exam_date AND a.starts_at = i.starts_at AND a.ends_at > $4) LIMIT 1`,
        [teacherIds, day, examId, startsAt, body.roomId, seat.ends_at]);
      if (taken) fail(409, `${taken.full_name} already watches ${taken.name} at that time.`);
      await tx.query("DELETE FROM exam_invigilators WHERE exam_id = $1 AND exam_date = $2 AND starts_at = $3 AND room_id = $4", [examId, day, startsAt, body.roomId]);
      for (const id of teacherIds) await tx.query("INSERT INTO exam_invigilators (exam_id, exam_date, starts_at, room_id, teacher_id) VALUES ($1, $2, $3, $4, $5)", [examId, day, startsAt, body.roomId, id]);
      await audit(tx, actor, "Invigilators", "Exam", examId, `${seat.name} on ${day} at ${startsAt}: ${teachers.map((item: any) => item.full_name).join(", ") || "nobody"}.`);
    });
    return this.plan(actor.institutionId, examId, { date: day, startsAt });
  },

  async publish(actor: Actor, examId: string, published: boolean) {
    const { exam, sittings } = await this.sittings(actor.institutionId, examId);
    const open = sittings.filter((item: any) => item.seated < item.students).length;
    if (published && (!sittings.length || open)) fail(409, sittings.length ? `${open} sitting(s) have students without a seat.` : "The timetable has no papers yet.");
    await postgresService.query("UPDATE acad_exams SET seats_published_at = $2 WHERE id = $1", [examId, published ? new Date() : null]);
    await audit(postgresService, actor, published ? "Published" : "Withdrawn", "Exam", examId, `${published ? "Published" : "Withdrew"} the seat plan of ${exam.name}.`);
    return this.sittings(actor.institutionId, examId);
  },
};
