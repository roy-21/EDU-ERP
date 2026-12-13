import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

// Module 8 for staff. Everything goes to core-api; AI work is passed on by core-api to ai-api.
export const classroomApi = {
  aiStatus: () => api.get("/classroom/ai-status"),
  classes: () => api.get("/classroom/classes"),
  get: (id) => api.get(`/classroom/classes/${id}`),
  addUnit: (classId, body) => api.post(`/classroom/classes/${classId}/units`, body),
  saveUnit: (unitId, body) => api.put(`/classroom/units/${unitId}`, body),
  removeUnit: (unitId) => api.delete(`/classroom/units/${unitId}`),
  addItem: (unitId, body) => api.post(`/classroom/units/${unitId}/items`, body),
  saveItem: (itemId, body) => api.put(`/classroom/items/${itemId}`, body),
  removeItem: (itemId) => api.delete(`/classroom/items/${itemId}`),
  file: (itemId) => api.get(`/classroom/items/${itemId}/file`),
  readForAi: (itemId) => api.post(`/classroom/items/${itemId}/ai-read`, {}),
  requestSummary: (itemId) => api.post(`/classroom/items/${itemId}/summary`, {}),
  saveSummary: (itemId, body) => api.put(`/classroom/items/${itemId}/summary`, body),
  share: (classId, sectionIds) => api.put(`/classroom/classes/${classId}/shares`, { sectionIds }),
  progress: (classId) => api.get(`/classroom/classes/${classId}/progress`),
  analytics: (classId) => api.get(`/classroom/classes/${classId}/analytics`),
  aiQuestions: (classId) => api.get(`/classroom/classes/${classId}/ai-questions`),
  practice: (classId) => api.get(`/classroom/classes/${classId}/practice`),
  requestPractice: (classId, body) => api.post(`/classroom/classes/${classId}/practice`, body),
  savePractice: (setId, body) => api.put(`/classroom/practice/${setId}`, body),
  removePractice: (setId) => api.delete(`/classroom/practice/${setId}`),
  threads: (classId) => api.get(`/classroom/classes/${classId}/threads`),
  startThread: (classId, body) => api.post(`/classroom/classes/${classId}/threads`, body),
  thread: (id) => api.get(`/classroom/threads/${id}`),
  reply: (id, body) => api.post(`/classroom/threads/${id}/replies`, body),
  updateThread: (id, body) => api.put(`/classroom/threads/${id}`, body),
};

// Module 8 for students (and, read-only, guardians), with the ward chosen by ?student=.
export const learningApi = (student) => {
  const q = qs({ student: student || undefined });
  return {
    classes: () => api.get(`/portal/classroom${q}`),
    get: (classId) => api.get(`/portal/classroom/classes/${classId}${q}`),
    file: (itemId) => api.get(`/portal/classroom/items/${itemId}/file${q}`),
    open: (itemId) => api.post(`/portal/classroom/items/${itemId}/open${q}`, {}),
    done: (itemId, done) => api.post(`/portal/classroom/items/${itemId}/done${q}`, { done }),
    attempt: (setId, answers) => api.post(`/portal/classroom/practice/${setId}/attempts${q}`, { answers }),
    questions: (classId) => api.get(`/portal/classroom/classes/${classId}/questions${q}`),
    ask: (classId, question) => api.post(`/portal/classroom/classes/${classId}/questions${q}`, { question }),
    question: (id) => api.get(`/portal/classroom/questions/${id}${q}`),
    rate: (id, helpful) => api.post(`/portal/classroom/questions/${id}/rating${q}`, { helpful }),
    threads: (classId) => api.get(`/portal/classroom/classes/${classId}/threads${q}`),
    startThread: (classId, body) => api.post(`/portal/classroom/classes/${classId}/threads${q}`, body),
    thread: (id) => api.get(`/portal/classroom/threads/${id}${q}`),
    reply: (id, body) => api.post(`/portal/classroom/threads/${id}/replies${q}`, body),
    updateThread: (id, body) => api.put(`/portal/classroom/threads/${id}${q}`, body),
  };
};
