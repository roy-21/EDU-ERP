import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

// Module 7 for staff. Everything goes to core-api; AI work is passed on by core-api to ai-api.
export const lmsApi = {
  overview: () => api.get("/lms/overview"),
  classes: () => api.get("/lms/classes"),
  klass: (id) => api.get(`/lms/classes/${id}`),
  // Assignments
  assignments: (classId) => api.get(`/lms/classes/${classId}/assignments`),
  addAssignment: (classId, body) => api.post(`/lms/classes/${classId}/assignments`, body),
  assignment: (id) => api.get(`/lms/assignments/${id}`),
  saveAssignment: (id, body) => api.put(`/lms/assignments/${id}`, body),
  removeAssignment: (id) => api.delete(`/lms/assignments/${id}`),
  attachment: (id) => api.get(`/lms/assignments/${id}/file`),
  returnAll: (id) => api.post(`/lms/assignments/${id}/return-all`, {}),
  extend: (id, studentId, body) => api.post(`/lms/assignments/${id}/students/${studentId}/extension`, body),
  paper: (id, studentId, body) => api.post(`/lms/assignments/${id}/students/${studentId}/paper`, body || {}),
  grade: (submissionId, body) => api.put(`/lms/submissions/${submissionId}/grade`, body),
  submissionFile: (fileId) => api.get(`/lms/submission-files/${fileId}`),
  checkSimilarity: (id) => api.post(`/lms/assignments/${id}/similarity`, {}),
  aiFeedback: (submissionId) => api.post(`/lms/submissions/${submissionId}/ai-feedback`, {}),
  // Rubrics
  rubrics: () => api.get("/lms/rubrics"),
  addRubric: (body) => api.post("/lms/rubrics", body),
  saveRubric: (id, body) => api.put(`/lms/rubrics/${id}`, body),
  removeRubric: (id) => api.delete(`/lms/rubrics/${id}`),
  // Question bank
  bankCourses: () => api.get("/lms/bank"),
  bank: (courseId, filters) => api.get(`/lms/bank/${courseId}${qs(filters)}`),
  addQuestion: (courseId, body) => api.post(`/lms/bank/${courseId}/questions`, body),
  saveQuestion: (courseId, id, body) => api.put(`/lms/bank/${courseId}/questions/${id}`, body),
  questionStatus: (id, status) => api.post(`/lms/questions/${id}/status`, { status }),
  generate: (courseId, body) => api.post(`/lms/bank/${courseId}/generate`, body),
  // Quizzes
  quizzes: (classId) => api.get(`/lms/classes/${classId}/quizzes`),
  addQuiz: (classId, body) => api.post(`/lms/classes/${classId}/quizzes`, body),
  quiz: (id) => api.get(`/lms/quizzes/${id}`),
  saveQuiz: (id, body) => api.put(`/lms/quizzes/${id}`, body),
  removeQuiz: (id) => api.delete(`/lms/quizzes/${id}`),
  analysis: (id) => api.get(`/lms/quizzes/${id}/analysis`),
  mark: (attemptId, marks) => api.put(`/lms/attempts/${attemptId}/marks`, { marks }),
  // Gradebook
  gradebook: (classId) => api.get(`/lms/classes/${classId}/gradebook`),
  sendToMarkSheet: (classId, body) => api.post(`/lms/classes/${classId}/gradebook/send`, body),
};

// Module 7 for students (and, read-only, guardians), with the ward chosen by ?student=.
export const myLmsApi = (student) => {
  const q = qs({ student: student || undefined });
  return {
    assignments: () => api.get(`/portal/lms/assignments${q}`),
    assignment: (id) => api.get(`/portal/lms/assignments/${id}${q}`),
    attachment: (id) => api.get(`/portal/lms/assignments/${id}/file${q}`),
    submit: (id, body) => api.post(`/portal/lms/assignments/${id}/submission${q}`, body),
    file: (fileId) => api.get(`/portal/lms/files/${fileId}${q}`),
    quizzes: () => api.get(`/portal/lms/quizzes${q}`),
    quiz: (id) => api.get(`/portal/lms/quizzes/${id}${q}`),
    start: (id) => api.post(`/portal/lms/quizzes/${id}/start${q}`, {}),
    save: (attemptId, answers) => api.put(`/portal/lms/attempts/${attemptId}${q}`, { answers }),
    submitAttempt: (attemptId, answers) => api.post(`/portal/lms/attempts/${attemptId}/submit${q}`, { answers }),
  };
};

// A file from the API ({ fileName, mimeType, contentBase64 }) opened in a new tab.
export const openFile = (file) => {
  const bytes = Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  const tab = window.open(url, "_blank", "noopener");
  if (!tab) {
    const link = document.createElement("a");
    link.href = url;
    link.download = file.fileName || "file";
    link.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

// A chosen file as { fileName, contentBase64 } for the API.
export const readFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ fileName: file.name, contentBase64: String(reader.result).split(",")[1] || "" });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

export const dhakaTime = (iso) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "—";

// "2026-12-02T15:30" in Dhaka time, for <input type="datetime-local">, and back.
export const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 6 * 3600_000);
  return d.toISOString().slice(0, 16);
};
export const fromLocalInput = (value) => (value ? new Date(`${value}:00+06:00`).toISOString() : null);

// A class's page in Module 7, on a tab, optionally opening one assignment ("&assignment=<id>").
export const classHref = (classId, tab = "assignments", extra = "") => `/admin/lms/class?id=${classId}&tab=${tab}${extra}`;
