import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

// Departments, programs, sessions, sections, courses and classes share one shape.
export const structureApi = {
  list: (kind) => api.get(`/academics/${kind}`),
  create: (kind, body) => api.post(`/academics/${kind}`, body),
  update: (kind, id, body) => api.put(`/academics/${kind}/${id}`, body),
  remove: (kind, id) => api.delete(`/academics/${kind}/${id}`),
};

export const teachersApi = {
  list: (filters) => api.get(`/teachers${qs(filters)}`),
  create: (body) => api.post("/teachers", body),
  update: (id, body) => api.put(`/teachers/${id}`, body),
  createAccount: (id) => api.post(`/teachers/${id}/account`, {}),
};

export const studentsApi = {
  list: (filters) => api.get(`/students${qs(filters)}`),
  get: (id) => api.get(`/students/${encodeURIComponent(id)}`),
  create: (body) => api.post("/students", body),
  update: (id, body) => api.put(`/students/${id}`, body),
  setStatus: (id, status, reason, sectionId) => api.post(`/students/${id}/status`, { status, reason, ...(sectionId !== undefined ? { sectionId } : {}) }),
  move: (studentIds, toSectionId) => api.post("/students/move", { studentIds, toSectionId }),
  createAccount: (id) => api.post(`/students/${id}/account`, {}),
  createGuardianAccount: (id) => api.post(`/students/${id}/guardian-account`, {}),
  admissionForm: () => api.get("/students/admission-form"),
  saveAdmissionForm: (body) => api.put("/students/admission-form", body),
  checkDuplicates: (body) => api.post("/students/check-duplicates", body),
  verify: (id, note) => api.post(`/students/${id}/verify`, { note }),
  uploadDocument: (id, body) => api.post(`/students/${id}/documents`, body),
  document: (id, documentId) => api.get(`/students/${id}/documents/${documentId}`),
  removeDocument: (id, documentId) => api.delete(`/students/${id}/documents/${documentId}`),
  lifelong: (id, school) => api.get(`/students/${encodeURIComponent(id)}/lifelong${school ? `?school=${encodeURIComponent(school)}` : ""}`),
  portfolio: (id) => api.get(`/students/${id}/portfolio`),
  addPortfolioItem: (id, body) => api.post(`/students/${id}/portfolio/items`, body),
  verifyPortfolioItem: (id, itemId, verification, note) => api.post(`/students/${id}/portfolio/items/${itemId}/verify`, { verification, note }),
  portfolioEvidence: (id, evidenceId) => api.get(`/students/${id}/portfolio/evidence/${evidenceId}`),
  saveHealthProfile: (id, body) => api.put(`/students/${id}/health/profile`, body),
  addVaccination: (id, body) => api.post(`/students/${id}/health/vaccinations`, body),
  addCheckup: (id, body) => api.post(`/students/${id}/health/checkups`, body),
  removeHealthEntry: (id, kind, entryId) => api.delete(`/students/${id}/health/${kind}/${entryId}`),
};

export const transfersApi = {
  list: () => api.get("/transfers"),
  requestOut: (studentId, body) => api.post(`/students/${studentId}/transfer-out`, body),
  issueCode: (studentId) => api.post(`/students/${studentId}/transfer-code`, {}),
  lookup: (permanentId) => api.get(`/registry/lookup${qs({ permanentId })}`),
  requestAccess: (body) => api.post("/registry/access", body),
  decide: (id, decision, note) => api.post(`/registry/access-requests/${id}/decide`, { decision, note }),
  withdraw: (id) => api.post(`/registry/access-requests/${id}/withdraw`, {}),
  record: (permanentId) => api.get(`/registry/students/${encodeURIComponent(permanentId)}`),
  document: (permanentId, documentId) => api.get(`/registry/students/${encodeURIComponent(permanentId)}/documents/${documentId}`),
};

export const promotionApi = {
  rules: () => api.get("/promotions/rules"),
  saveRule: (body) => api.put("/promotions/rules", body),
  preview: (sectionId) => api.get(`/promotions/sections/${sectionId}`),
  apply: (sectionId, body) => api.post(`/promotions/sections/${sectionId}/apply`, body),
};

export const teachingApi = {
  classes: (purpose) => api.get(`/teaching/classes${qs({ for: purpose })}`),
  attendanceSheet: (classId, date, slot) => api.get(`/attendance/classes/${classId}/sheet${qs({ date, slot })}`),
  saveAttendance: (classId, body) => api.post(`/attendance/classes/${classId}`, body),
  attendanceReport: (classId) => api.get(`/attendance/classes/${classId}/report`),
  exams: (sessionId) => api.get(`/exams${qs({ sessionId })}`),
  createExam: (body) => api.post("/exams", body),
  updateExam: (id, body) => api.put(`/exams/${id}`, body),
  deleteExam: (id) => api.delete(`/exams/${id}`),
  assessments: (classId) => api.get(`/exams/classes/${classId}/assessments`),
  marksSheet: (assessmentId) => api.get(`/exams/assessments/${assessmentId}`),
  saveMarks: (assessmentId, body) => api.put(`/exams/assessments/${assessmentId}/marks`, body),
  lock: (assessmentId) => api.post(`/exams/assessments/${assessmentId}/lock`, {}),
  unlock: (assessmentId) => api.post(`/exams/assessments/${assessmentId}/unlock`, {}),
  results: (classId) => api.get(`/exams/classes/${classId}/results`),
  publish: (classId) => api.post(`/exams/classes/${classId}/publish`, {}),
  withdraw: (classId) => api.post(`/exams/classes/${classId}/withdraw`, {}),
};
