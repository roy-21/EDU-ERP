import api from "./api";

// Class routines and the academic calendar.
const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const scheduleApi = {
  routine: (sectionId) => api.get(`/schedule/routine/sections/${sectionId}`),
  saveRoutine: (sectionId, slots) => api.put(`/schedule/routine/sections/${sectionId}`, { slots }),
  myRoutine: () => api.get("/schedule/routine/mine"),
  calendar: (from, to) => api.get(`/schedule/calendar${qs({ from, to })}`),
  addDay: (body) => api.post("/schedule/calendar", body),
  updateDay: (id, body) => api.put(`/schedule/calendar/${id}`, body),
  removeDay: (id) => api.delete(`/schedule/calendar/${id}`),
  setWeeklyOff: (weeklyOff) => api.put("/schedule/calendar/weekly-off", { weeklyOff }),
};

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Bangladesh weeks start on Saturday.
export const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];
