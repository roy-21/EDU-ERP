import api from "./api";

// Module 23: where attendance and results are heading, what to teach again, what to do next.
const one = (name, value) => (value ? `?${name}=${encodeURIComponent(value)}` : "");
export const analyticsApi = {
  attendance: () => api.get("/analytics/attendance"),
  section: (id, minimum) => api.get(`/analytics/attendance/sections/${id}${one("minimum", minimum)}`),
  results: (classId) => api.get(`/analytics/results${one("class", classId)}`),
  gaps: (classId) => api.get(`/analytics/gaps${one("class", classId)}`),
  advice: () => api.get("/analytics/advice"),
  mark: (key, state, note = "") => api.post("/analytics/advice", { key, state, note }),
  board: (kind) => api.get(`/analytics/boards/${kind}`),
  ask: (question) => api.post("/analytics/ask", { question }),
};
