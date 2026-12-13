import api from "./api";

const qs = (params) => {
  const text = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== "")).toString();
  return text ? `?${text}` : "";
};

// Student ID cards.
export const idCardApi = {
  design: () => api.get("/id-cards/design"),
  saveDesign: (body) => api.put("/id-cards/design", body),
  list: (filters) => api.get(`/id-cards${qs(filters)}`),
  issue: (body) => api.post("/id-cards/issue", body),
  print: (ids, preview = false) => api.post("/id-cards/print", { ids, preview }),
  history: (studentId) => api.get(`/id-cards/students/${studentId}`),
  handOver: (id) => api.post(`/id-cards/${id}/hand-over`, {}),
  lost: (id, note) => api.post(`/id-cards/${id}/lost`, { note }),
  cancel: (id, note) => api.post(`/id-cards/${id}/cancel`, { note }),
  setChip: (id, chipNo) => api.put(`/id-cards/${id}/chip`, { chipNo }),
  check: (token) => api.get(`/public/id-cards/${encodeURIComponent(token)}`),
  mine: (student) => api.get(`/portal/id-card${qs({ student })}`),
  reportLost: (student) => api.post(`/portal/id-card/lost${qs({ student })}`, {}),
};

// How students are doing, for Student Management.
export const studentAnalyticsApi = {
  overview: (section) => api.get(`/student-analytics${qs({ section })}`),
  one: (id) => api.get(`/student-analytics/${encodeURIComponent(id)}`),
};

// Teachers' workload and students' feedback about teaching.
export const teacherWorkApi = {
  list: () => api.get("/teacher-work"),
  one: (id) => api.get(`/teacher-work/${id}`),
  mine: () => api.get("/teacher-work/mine"),
  saveLimits: (body) => api.put("/teacher-work/limits", body),
};
export const feedbackApi = {
  list: () => api.get("/teacher-feedback"),
  start: (body) => api.post("/teacher-feedback", body),
  round: (id) => api.get(`/teacher-feedback/${id}`),
  classResult: (id, classId) => api.get(`/teacher-feedback/${id}/classes/${classId}`),
  close: (id) => api.post(`/teacher-feedback/${id}/close`, {}),
  share: (id) => api.post(`/teacher-feedback/${id}/share`, {}),
  hide: (id, paperId, hidden) => api.post(`/teacher-feedback/${id}/comments/${paperId}`, { hidden }),
  waiting: () => api.get("/portal/feedback"),
  answer: (body) => api.post("/portal/feedback", body),
};
