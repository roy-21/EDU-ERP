import api from "./api";

const qs = (params) => {
  const text = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== "")).toString();
  return text ? `?${text}` : "";
};

// Module 6: timetable, halls and seats, tabulation, transcripts, retakes and improvements.
export const examinationApi = {
  rooms: () => api.get("/examination/rooms"),
  saveRoom: (id, body) => (id ? api.put(`/examination/rooms/${id}`, body) : api.post("/examination/rooms", body)),
  deleteRoom: (id) => api.delete(`/examination/rooms/${id}`),
  timetable: (examId) => api.get(`/examination/exams/${examId}/timetable`),
  saveTimetable: (examId, papers) => api.put(`/examination/exams/${examId}/timetable`, { papers }),
  publishTimetable: (examId, published) => api.post(`/examination/exams/${examId}/timetable/publish`, { published }),
  sittings: (examId) => api.get(`/examination/exams/${examId}/sittings`),
  seats: (examId, date, startsAt) => api.get(`/examination/exams/${examId}/seats${qs({ date, startsAt })}`),
  makeSeats: (examId, body) => api.post(`/examination/exams/${examId}/seats`, body),
  saveInvigilators: (examId, body) => api.put(`/examination/exams/${examId}/invigilators`, body),
  publishSeats: (examId, published) => api.post(`/examination/exams/${examId}/seats/publish`, { published }),
  tabulationSections: () => api.get("/examination/tabulation"),
  tabulation: (sectionId) => api.get(`/examination/tabulation/${sectionId}`),
  students: (search) => api.get(`/examination/students${qs({ search })}`),
  transcript: (studentId) => api.get(`/examination/students/${studentId}/transcript`),
  rules: () => api.get("/examination/resits/rules"),
  saveRules: (body) => api.put("/examination/resits/rules", body),
  resits: (filters) => api.get(`/examination/resits${qs(filters)}`),
  addResit: (body) => api.post("/examination/resits", body),
  decide: (id, body) => api.post(`/examination/resits/${id}/decide`, body),
  result: (id, body) => api.post(`/examination/resits/${id}/result`, body),
  mine: (student) => api.get(`/portal/exams${qs({ student })}`),
  ask: (body) => api.post("/portal/exams/resits", body),
  takeBack: (id) => api.post(`/portal/exams/resits/${id}/cancel`, {}),
};
