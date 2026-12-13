// Synthetic national data for load tests: N schools spread over Bangladesh's 64 districts, each with
// students, teachers, 20 days of attendance and published exam results, all linked (sharing everything)
// with one ministry. Every id starts with "bench-<run>-", so a run can be removed completely.
//
//   node bench/seed.js 500            # seed 500 schools, prints the run id
//   node bench/cleanup.js <run>       # remove them
//
// Schools differ by area: remote and rural schools have lower attendance and results, fewer computers
// and more students per teacher, as a planner would expect. Numbers are made up; nothing is real.
const path = require("path");
process.chdir(path.join(__dirname, ".."));
require("dotenv").config();
const { postgresService } = require("../dist/database/postgres");
const { ensureUser } = require("../test/hostel-helpers");

const DIVISIONS = {
  Barishal: ["Barguna", "Barishal", "Bhola", "Jhalokati", "Patuakhali", "Pirojpur"],
  Chattogram: ["Bandarban", "Brahmanbaria", "Chandpur", "Chattogram", "Cox's Bazar", "Cumilla", "Feni", "Khagrachhari", "Lakshmipur", "Noakhali", "Rangamati"],
  Dhaka: ["Dhaka", "Faridpur", "Gazipur", "Gopalganj", "Kishoreganj", "Madaripur", "Manikganj", "Munshiganj", "Narayanganj", "Narsingdi", "Rajbari", "Shariatpur", "Tangail"],
  Khulna: ["Bagerhat", "Chuadanga", "Jashore", "Jhenaidah", "Khulna", "Kushtia", "Magura", "Meherpur", "Narail", "Satkhira"],
  Mymensingh: ["Jamalpur", "Mymensingh", "Netrokona", "Sherpur"],
  Rajshahi: ["Bogura", "Chapainawabganj", "Joypurhat", "Naogaon", "Natore", "Pabna", "Rajshahi", "Sirajganj"],
  Rangpur: ["Dinajpur", "Gaibandha", "Kurigram", "Lalmonirhat", "Nilphamari", "Panchagarh", "Rangpur", "Thakurgaon"],
  Sylhet: ["Habiganj", "Moulvibazar", "Sunamganj", "Sylhet"],
};
const PLACES = Object.entries(DIVISIONS).flatMap(([division, districts]) => districts.map((district) => ({ division, district })));
// area: share of schools, attendance, mean mark, students per teacher, computers per 100 students
const AREAS = [
  ["URBAN", 0.25, 0.92, 62, 28, 6], ["SEMI_URBAN", 0.2, 0.88, 56, 34, 3], ["RURAL", 0.4, 0.82, 50, 42, 1.5], ["REMOTE", 0.15, 0.72, 44, 55, 0.5],
];

// A small seeded generator, so a run with the same size and seed makes the same schools.
let seed = Number(process.env.BENCH_SEED || 7);
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = () => {
  let r = rand();
  for (const a of AREAS) {
    if ((r -= a[1]) <= 0) return a;
  }
  return AREAS[AREAS.length - 1];
};

const seedSchool = async (tx, run, k) => {
  const inst = `bench-${run}-${k}`;
  const place = PLACES[k % PLACES.length];
  const [area, , presence, meanMark, perTeacher, computersPer100] = pick();
  const quality = 0.85 + rand() * 0.3; // how this school does compared with its area
  const students = Math.round(40 + rand() * 80);
  const teachers = Math.max(1, Math.round(students / (perTeacher * (0.8 + rand() * 0.4))));
  const computers = Math.round((students * computersPer100 * (0.5 + rand())) / 100);
  const code = `B${run}${k}`.toUpperCase().slice(0, 20);
  await tx.query("INSERT INTO erp_tenants (id, code, name, type, status) VALUES ($1, $2, $3, 'School', 'ACTIVE')", [inst, code, `Bench School ${k} (${place.district})`]);
  await tx.query(
    `INSERT INTO erp_institution_profiles (tenant_id, division, district, upazila, area, ownership, levels, classrooms, science_labs, computer_labs, computers,
       has_electricity, has_internet, has_safe_water, has_separate_toilets)
     VALUES ($1, $2, $3, $4, $5, $6, '{SECONDARY}', $7, $8, $9, $10, $11, $12, $13, $14)`,
    [inst, place.division, place.district, `Upazila ${1 + (k % 5)}`, area, rand() < 0.3 ? "GOVERNMENT" : "MPO", Math.max(2, Math.round(students / 45)),
      area === "REMOTE" ? 0 : 1, computers ? 1 : 0, computers, area !== "REMOTE" || rand() < 0.6, area === "URBAN" || rand() < 0.3, rand() < 0.85, rand() < 0.7]);
  await tx.query("INSERT INTO acad_departments (id, institution_id, code, name) VALUES ($1, $2, 'GEN', 'General')", [`${inst}-d`, inst]);
  await tx.query("INSERT INTO acad_programs (id, institution_id, department_id, code, name, term_count, term_label) VALUES ($1, $2, $3, 'SEC', 'Secondary', 10, 'Class')", [`${inst}-p`, inst, `${inst}-d`]);
  await tx.query("INSERT INTO acad_sessions (id, institution_id, name, starts_on, ends_on, is_current) VALUES ($1, $2, '2026', '2026-01-01', '2026-12-31', TRUE)", [`${inst}-y`, inst]);
  await tx.query("INSERT INTO acad_sections (id, institution_id, program_id, session_id, term_no, name, capacity) VALUES ($1, $2, $3, $4, 8, 'A', 200)", [`${inst}-sec`, inst, `${inst}-p`, `${inst}-y`]);
  await tx.query("INSERT INTO acad_courses (id, institution_id, department_id, code, title, credits) VALUES ($1, $2, $3, 'BAN', 'Bangla', 3)", [`${inst}-c`, inst, `${inst}-d`]);
  await tx.query(
    `INSERT INTO acad_teachers (id, institution_id, employee_no, full_name, department_id) SELECT $1 || '-t' || g, $2, 'T' || g, 'Teacher ' || g, $3 FROM generate_series(1, $4) g`,
    [inst, inst, `${inst}-d`, teachers]);
  await tx.query("INSERT INTO acad_classes (id, institution_id, course_id, section_id, teacher_id, results_published_at) VALUES ($1, $2, $3, $4, $5, NOW())",
    [`${inst}-k`, inst, `${inst}-c`, `${inst}-sec`, `${inst}-t1`]);
  // Students: about a quarter admitted this year; a few left in the last year.
  await tx.query(
    `INSERT INTO acad_students (id, institution_id, student_no, full_name, program_id, section_id, gender, status, admission_date, updated_at)
     SELECT $1 || '-s' || g, $1, 'S' || g, 'Student ' || g, $2, $3, CASE WHEN g % 2 = 0 THEN 'FEMALE' ELSE 'MALE' END,
       CASE WHEN g % 33 = 0 THEN 'DROPPED' ELSE 'ACTIVE' END,
       CASE WHEN g % 4 = 0 THEN CURRENT_DATE - 30 ELSE CURRENT_DATE - 500 END, NOW()
     FROM generate_series(1, $4) g`, [inst, `${inst}-p`, `${inst}-sec`, students]);
  // 20 school days of attendance.
  await tx.query(
    `INSERT INTO acad_attendance_sessions (id, institution_id, class_id, held_on, slot, taken_by)
     SELECT $1 || '-a' || d, $1, $2, (NOW() AT TIME ZONE 'Asia/Dhaka')::date - d, '1', 'bench' FROM generate_series(1, 20) d`, [inst, `${inst}-k`]);
  await tx.query(
    `INSERT INTO acad_attendance_marks (session_id, student_id, status)
     SELECT $1 || '-a' || d, $1 || '-s' || g, CASE WHEN random() < $3 THEN 'PRESENT' ELSE 'ABSENT' END
     FROM generate_series(1, 20) d, generate_series(1, $2) g WHERE g % 33 <> 0`, [inst, students, Math.min(0.99, presence * quality)]);
  // One final exam, locked and published.
  await tx.query("INSERT INTO acad_exams (id, institution_id, session_id, name, weight, default_max_marks) VALUES ($1, $2, $3, 'Final', 100, 100)", [`${inst}-x`, inst, `${inst}-y`]);
  await tx.query("INSERT INTO acad_assessments (id, institution_id, exam_id, class_id, max_marks, locked_at) VALUES ($1, $2, $3, $4, 100, NOW())", [`${inst}-as`, inst, `${inst}-x`, `${inst}-k`]);
  await tx.query(
    `INSERT INTO acad_marks (assessment_id, student_id, marks, entered_by)
     SELECT $1, $2 || '-s' || g, GREATEST(0, LEAST(100, ROUND(($3 + (random() - 0.5) * 60)::numeric, 1))), 'bench'
     FROM generate_series(1, $4) g WHERE g % 33 <> 0`, [`${inst}-as`, inst, meanMark * quality, students]);
  return { inst, students };
};

(async () => {
  const count = Number(process.argv[2] || 100);
  const run = process.argv[3] || Date.now().toString(36).slice(-5);
  await postgresService.initialize();
  const ministry = `bench-${run}-ministry`;
  await ensureUser("ADMIN", ministry);
  await postgresService.query("UPDATE erp_tenants SET type = 'Ministry / Directorate', name = $2 WHERE id = $1", [ministry, `Bench Ministry ${run}`]);
  const started = Date.now();
  let students = 0;
  for (let k = 1; k <= count; k += 25) {
    await postgresService.transaction(async (tx) => {
      for (let j = k; j < Math.min(k + 25, count + 1); j += 1) {
        const made = await seedSchool(tx, run, j);
        students += made.students;
        await tx.query(
          `INSERT INTO erp_authority_links (id, authority_id, institution_id, status, requested_shares, shares, decided_at)
           VALUES ($1, $2, $3, 'ACTIVE', '{PROFILE,ENROLMENT,ATTENDANCE,RESULTS,STAFF,DROPOUT}', '{PROFILE,ENROLMENT,ATTENDANCE,RESULTS,STAFF,DROPOUT}', NOW())`,
          [`${made.inst}-link`, ministry, made.inst]);
      }
    });
    process.stdout.write(`\r  seeded ${Math.min(k + 24, count)} of ${count} schools`);
  }
  console.log(`\nRun ${run}: ${count} schools, ${students} students, ministry ${ministry}, ${Math.round((Date.now() - started) / 1000)} s.`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
