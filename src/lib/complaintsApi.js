import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

// The guardian's or student's own complaints about one student.
export const myComplaintsApi = {
  list: (student) => api.get(`/portal/complaints${qs({ student })}`),
  get: (id, student) => api.get(`/portal/complaints/${id}${qs({ student })}`),
  raise: (body, student) => api.post(`/portal/complaints${qs({ student })}`, body),
  reply: (id, body, student) => api.post(`/portal/complaints/${id}/replies${qs({ student })}`, { body }),
  reopen: (id, reason, student) => api.post(`/portal/complaints/${id}/reopen${qs({ student })}`, { reason }),
  close: (id, body, student) => api.post(`/portal/complaints/${id}/close${qs({ student })}`, body),
  appeal: (id, reason, student) => api.post(`/portal/complaints/${id}/appeal${qs({ student })}`, { reason }),
  // What can be challenged: released marks, absent or late marks, invoices.
  options: (kind, student) => api.get(`/portal/complaints/options${qs({ kind, student })}`),
};

// The office's side.
export const complaintsApi = {
  list: (filters) => api.get(`/complaints${qs(filters)}`),
  get: (id) => api.get(`/complaints/${id}`),
  summary: () => api.get("/complaints/summary"),
  handlers: () => api.get("/complaints/handlers"),
  reply: (id, body, internal) => api.post(`/complaints/${id}/replies`, { body, internal }),
  setStatus: (id, status, note, outcome) => api.put(`/complaints/${id}/status`, { status, note, outcome: outcome || undefined }),
  setDue: (id, dueOn) => api.put(`/complaints/${id}/due`, { dueOn }),
  correctAttendance: (id, status, note) => api.post(`/complaints/${id}/correct-attendance`, { status, note }),
  assign: (id, userId) => api.put(`/complaints/${id}/assignee`, { userId: userId || null }),
  setPriority: (id, priority) => api.put(`/complaints/${id}/priority`, { priority }),
};

export const COMPLAINT_STATUS = {
  OPEN: ["Open", "bg-amber-100 text-amber-800"],
  IN_PROGRESS: ["Being looked into", "bg-blue-100 text-blue-800"],
  RESOLVED: ["Resolved", "bg-green-100 text-green-800"],
  CLOSED: ["Closed", "bg-slate-100 text-slate-700"],
};
export const PRIORITY = {
  URGENT: ["Urgent", "bg-red-600 text-white"],
  HIGH: ["High", "bg-red-100 text-red-800"],
  NORMAL: ["Normal", "bg-slate-100 text-slate-700"],
  LOW: ["Low", "bg-slate-50 text-slate-500"],
};

export const OUTCOME = {
  ACCEPTED: ["Accepted", "bg-green-100 text-green-800"],
  PARTLY: ["Partly accepted", "bg-amber-100 text-amber-800"],
  REJECTED: ["Not accepted", "bg-red-100 text-red-800"],
};
export const KIND = {
  COMPLAINT: ["Complaint", "bg-slate-100 text-slate-700"],
  RESULT: ["Result challenge", "bg-blue-100 text-blue-800"],
  ATTENDANCE: ["Attendance challenge", "bg-purple-100 text-purple-800"],
  PAYMENT: ["Payment issue", "bg-amber-100 text-amber-800"],
  APPEAL: ["Appeal", "bg-indigo-100 text-indigo-800"],
};
export const ATTENDANCE_WORD = { PRESENT: "present", LATE: "late", EXCUSED: "excused", ABSENT: "absent" };
// The office page for each kind of case.
export const OFFICE_PAGE = {
  COMPLAINT: "/admin/objection/complaint", RESULT: "/admin/objection/result-challenge", ATTENDANCE: "/admin/objection/attendance-challenge",
  PAYMENT: "/admin/objection/payment-issue", APPEAL: "/admin/objection/appeal",
};

// One line of a case's timeline, in words.
export const describeEvent = (event, forOffice) => {
  const label = (status) => COMPLAINT_STATUS[status]?.[0]?.toLowerCase() || status;
  switch (event.kind) {
    case "CREATED": return event.side === "SYSTEM" ? "opened it from a voice call" : "raised it";
    case "REPLY": return forOffice && event.side === "STAFF" ? "replied" : "wrote";
    case "NOTE": return "added an internal note";
    case "STATUS":
      if (event.to === "CLOSED" && event.from !== "RESOLVED" && event.side === "RAISER") return "withdrew it";
      if (event.to === "IN_PROGRESS" && event.from === "RESOLVED" && event.side === "RAISER") return "reopened it — not solved";
      return `marked it ${label(event.to)}`;
    case "ASSIGN": return event.to ? `assigned it to ${event.to}` : "removed the assignment";
    case "PRIORITY": return `set priority to ${PRIORITY[event.to]?.[0]?.toLowerCase() || event.to}`;
    case "RATING": return `rated the handling ${event.to}/5`;
    case "DUE": return `set the due date to ${event.to}`;
    case "APPEALED": return `appealed the decision (${event.to})`;
    case "CORRECTED": return `corrected the attendance from ${ATTENDANCE_WORD[event.from] || event.from} to ${ATTENDANCE_WORD[event.to] || event.to}`;
    default: return event.kind.toLowerCase();
  }
};
