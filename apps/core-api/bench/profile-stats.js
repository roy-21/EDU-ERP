// Where the time goes when one institution's totals are worked out: node bench/profile-stats.js <institution id>
const path = require("path");
process.chdir(path.join(__dirname, ".."));
require("dotenv").config();
const { postgresService } = require("../dist/database/postgres");

const QUERIES = {
  enrolment: `SELECT COUNT(*) FROM acad_students WHERE institution_id = $1 AND status = 'ACTIVE'`,
  attendance: `SELECT m.student_id, COUNT(*) FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id JOIN acad_students st ON st.id = m.student_id
     WHERE s.institution_id = $1 AND st.status = 'ACTIVE' AND s.held_on >= (NOW() AT TIME ZONE 'Asia/Dhaka')::date - 30 GROUP BY m.student_id`,
  staff: `SELECT (SELECT COUNT(*) FROM acad_teachers WHERE institution_id = $1 AND status = 'ACTIVE'), (SELECT COUNT(*) FROM hr_staff WHERE institution_id = $1 AND status = 'ACTIVE')`,
  moves: `SELECT COUNT(*) FILTER (WHERE status = 'DROPPED') FROM acad_students WHERE institution_id = $1`,
  publishedClasses: `SELECT k.id FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id
     WHERE k.institution_id = $1 AND k.results_published_at IS NOT NULL AND se.is_current`,
};

(async () => {
  const id = process.argv[2];
  await postgresService.initialize();
  for (const [name, sql] of Object.entries(QUERIES)) {
    const t = performance.now();
    await postgresService.query(sql, [id]);
    console.log(`${name.padEnd(18)} ${Math.round(performance.now() - t)} ms`);
  }
  const { rows } = await postgresService.query(QUERIES.publishedClasses, [id]);
  const { computeClass } = require("../dist/modules/academics/teaching.service");
  for (const row of rows) {
    const t = performance.now();
    await computeClass(row.id, id);
    console.log(`computeClass       ${Math.round(performance.now() - t)} ms`);
    const plan = await postgresService.query(
      `EXPLAIN (ANALYZE, FORMAT TEXT) SELECT st.id FROM acad_students st
       WHERE (st.section_id = $1 AND st.status = 'ACTIVE')
          OR EXISTS (SELECT 1 FROM acad_student_terms t WHERE t.student_id = st.id AND t.section_id = $1 AND t.outcome IN ('PROMOTED', 'CONDITIONAL', 'DETAINED', 'GRADUATED'))
          OR EXISTS (SELECT 1 FROM acad_marks m JOIN acad_assessments a ON a.id = m.assessment_id WHERE a.class_id = $2 AND m.student_id = st.id)`,
      [`${id}-sec`, row.id]);
    console.log(plan.rows.map((r) => r["QUERY PLAN"]).filter((l) => /Seq Scan|Execution Time|Index/.test(l)).join("\n"));
  }
  process.exit(0);
})();
