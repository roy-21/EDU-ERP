import { postgresService } from "../../database/postgres";
import { fail, text, todayBd } from "../academics/academics.common";
import { Actor } from "../identity/identity.service";
import { DATASETS, Spec } from "../reports/reports.catalog";
import { cleanSpec, reportsService } from "../reports/reports.service";
import { askAi } from "./learning.service";

// Ready boards for teachers, departments and the whole institution, and questions in plain words.
// Both are reports: the same catalogue, the same rights, the same figures.

type Chart = { title: string; about?: string; spec: Spec };
const avg = (key: string) => ({ fn: "avg" as const, key }), count = { fn: "count" as const };
const year = { key: "held_on", op: "last", value: "365" }, active = { key: "status", op: "eq", value: "Active" };
export const BOARDS: Record<string, Chart[]> = {
  teacher: [
    { title: "Teaching now", about: "Classes, students and credits in the current session.", spec: { dataset: "teachers", groupBy: ["employee_no", "full_name"], measures: [{ fn: "sum", key: "classes" }, { fn: "sum", key: "students" }, { fn: "sum", key: "credits" }], filters: [{ key: "classes", op: "gte", value: "1" }] } },
    { title: "Attendance in their classes", about: "Last 12 months.", spec: { dataset: "attendance", groupBy: ["teacher"], measures: [count, avg("present")], filters: [year] } },
    { title: "Passed, in published results", about: "Every result of every class the teacher taught.", spec: { dataset: "results", groupBy: ["teacher"], measures: [count, avg("percent"), avg("passed")] } },
    { title: "Passed, by course and teacher", about: "The same course taught by different teachers, side by side.", spec: { dataset: "results", groupBy: ["course", "teacher"], measures: [count, avg("percent"), avg("passed")] } },
  ],
  department: [
    { title: "Passed, in published results", spec: { dataset: "results", groupBy: ["department"], measures: [count, avg("percent"), avg("passed")] } },
    { title: "Average CGPA", spec: { dataset: "standing", groupBy: ["department"], measures: [count, avg("attendance"), avg("cgpa")] } },
    { title: "Attendance", about: "Last 12 months.", spec: { dataset: "attendance", groupBy: ["department"], measures: [count, avg("present")], filters: [year] } },
    { title: "Students", spec: { dataset: "students", groupBy: ["department"], measures: [count], filters: [active] } },
    { title: "Credits for each teacher", about: "Average of the teachers of each department.", spec: { dataset: "teachers", groupBy: ["department"], measures: [count, avg("students"), avg("credits")], filters: [active] } },
    { title: "Passed, by course", about: "Courses with few passes are worth a look.", spec: { dataset: "results", groupBy: ["department", "course"], measures: [count, avg("percent"), avg("passed")] } },
  ],
  university: [
    { title: "Attendance, month by month", spec: { dataset: "attendance", groupBy: ["held_on:month"], measures: [count, avg("present")] } },
    { title: "Passed, by session", spec: { dataset: "results", groupBy: ["session"], measures: [count, avg("percent"), avg("passed")] } },
    { title: "Admissions, by year", spec: { dataset: "students", groupBy: ["admitted_on:year"], measures: [count] } },
    { title: "Students, by program", spec: { dataset: "students", groupBy: ["program"], measures: [count], filters: [active] } },
    { title: "Average CGPA, by program", spec: { dataset: "standing", groupBy: ["program"], measures: [count, avg("cgpa")] } },
    { title: "Fees received, month by month", spec: { dataset: "payments", groupBy: ["paid_on:month"], measures: [count, { fn: "sum", key: "amount" }], filters: [{ key: "status", op: "eq", value: "Confirmed" }] } },
  ],
};

// What the choice columns hold, for the language model. Names of people are never among them.
const PLACE = ["program", "department", "session"], remembered = new Map<string, { at: number; datasets: any[] }>();
const catalogueFor = async (actor: Actor): Promise<any[]> => {
  const open = DATASETS.filter((item) => actor.permissions.includes(item.needs)), id = `${actor.institutionId}|${open.map((item) => item.key).join()}`, kept = remembered.get(id);
  if (kept && Date.now() - kept.at < 600_000) return kept.datasets;
  const found = new Map<string, string[]>(), datasets = [];
  for (const dataset of open) {
    const columns = [];
    for (const { key, label, type } of dataset.columns) {
      const at = PLACE.includes(key) ? key : `${dataset.key}.${key}`;
      // "teacher" holds names, and sections are called A or B everywhere. Worked-out datasets are slow to list.
      if (type === "choice" && !["teacher", "section"].includes(key) && !found.has(at) && !dataset.load) found.set(at, await reportsService.values(actor.institutionId, actor.permissions, dataset.key, key));
      const values = type === "choice" ? found.get(at) || [] : [];
      columns.push({ key, label, type, values: values.length <= 25 ? values.filter((value) => value.length <= 80) : [] });
    }
    datasets.push({ key: dataset.key, label: dataset.label, columns });
  }
  if (remembered.size > 500) remembered.clear();
  remembered.set(id, { at: Date.now(), datasets });
  return datasets;
};

// Every word that is part of somebody's name here is replaced, so no name leaves core-api.
const WORD = /[\p{L}\p{M}.]+/gu;
export const hideNames = async (inst: string, question: string) => {
  const known = new Set(DATASETS.flatMap((item) => [item.label, ...item.columns.map((column) => column.label)]).join(" ").toLowerCase().match(WORD));
  const words = [...new Set((question.match(WORD) || []).map((word) => word.toLowerCase()).filter((word) => word.length > 2 && !known.has(word)))];
  const { rows } = await postgresService.query(
    `SELECT DISTINCT w FROM (SELECT LOWER(REGEXP_SPLIT_TO_TABLE(full_name, '\\s+')) AS w FROM acad_students WHERE institution_id = $1 UNION SELECT LOWER(REGEXP_SPLIT_TO_TABLE(full_name, '\\s+')) FROM acad_teachers WHERE institution_id = $1
       UNION SELECT LOWER(REGEXP_SPLIT_TO_TABLE(full_name, '\\s+')) FROM hr_staff WHERE institution_id = $1) x WHERE w = ANY($2)`, [inst, words]);
  const parts = new Set(rows.map((row: any) => row.w)), people: string[] = [];
  const hidden = question.replace(/[\p{L}\p{M}.]+(?:\s+[\p{L}\p{M}.]+)*/gu, (run) => {
    const out: string[] = [];
    let name: string[] = [];
    const close = () => {
      if (!name.length) return;
      people.push(name.join(" "));
      out.push(`PERSON${people.length}`);
      name = [];
    };
    for (const word of run.split(/\s+/)) {
      if (parts.has(word.toLowerCase())) name.push(word);
      else { close(); out.push(word); }
    }
    close();
    return out.join(" ");
  });
  return { hidden, show: (value: string) => value.replace(/PERSON\s?(\d+)/gi, (whole, n) => people[Number(n) - 1] || whole) };
};

export const boardService = {
  async board(actor: Actor, kind: string) {
    const charts = BOARDS[kind] || fail(404, "This board does not exist."), out = [];
    for (const chart of charts) {
      if (actor.permissions.includes(DATASETS.find((item) => item.key === chart.spec.dataset)!.needs)) out.push({ title: chart.title, about: chart.about || "", result: await reportsService.run(actor.institutionId, actor.permissions, chart.spec, 200) });
    }
    return { charts: out, hidden: charts.length - out.length };
  },

  async ask(actor: Actor, body: any) {
    if (!actor.permissions.includes("reports.read")) fail(403, "To ask questions you also need the right to see reports.");
    const question = text(body?.question, "Question", 300, true);
    if (question.length < 5) fail(400, "Write the question in a few words.");
    const datasets = await catalogueFor(actor);
    if (!datasets.length) fail(403, "You have no right to see any of the data a question could be about.");
    const { hidden, show } = await hideNames(actor.institutionId, question), unclear = { question, understood: false, spec: null, read: "" };
    const answer = await askAi("question", { question: hidden, today: todayBd(), datasets }, "The question", 280_000);
    const dataset = DATASETS.find((item) => item.key === answer.spec?.dataset);
    if (!answer.understood || !dataset) return unclear;
    for (const filter of answer.spec.filters) {
      filter.value = show(filter.value);
      if (dataset.columns.find((item) => item.key === filter.key)?.type !== "choice" || !["eq", "ne"].includes(filter.op)) continue;
      // The model may write "cse" where the records say "BSc in CSE".
      const values = await reportsService.values(actor.institutionId, actor.permissions, dataset.key, filter.key), given = filter.value.toLowerCase();
      filter.value = values.find((value) => value.toLowerCase() === given) || values.find((value) => value.toLowerCase().includes(given)) || filter.value;
    }
    // Two people may have the same name: their number goes with it.
    const names = [...(answer.spec.groupBy || []), ...(answer.spec.columns || [])];
    for (const [name, number] of [["full_name", "student_no"], ["full_name", "employee_no"], ["student_name", "student_no"], ["borrower_name", "borrower_no"]]) {
      if (!names.includes(name) || names.includes(number) || !dataset.columns.some((item) => item.key === number)) continue;
      if (answer.spec.groupBy?.includes(name)) answer.spec.groupBy.unshift(number); else answer.spec.columns.unshift(number);
    }
    // Payments taken back are not money received.
    if (dataset.key === "payments" && !answer.spec.filters.some((item: any) => item.key === "status")) answer.spec.filters.push({ key: "status", op: "eq", value: "Confirmed" });
    let spec: Spec;
    try { spec = cleanSpec(actor.permissions, { ...answer.spec, top: answer.top }); } catch { return unclear; }
    return { question, understood: true, spec, read: show(String(answer.read || "")) };
  },
};
