import { api } from "./api";
import { uploadFile } from "./libraryApi";

// Module 15, Research Management. Staff (admin pages) and students (portal) use the same calls;
// the server decides what each may do.
const BASE = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";
const qs = (params = {}) => {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== "");
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : "";
};

export const research = {
  me: () => api.get("/research/me"),
  summary: () => api.get("/research/summary"),
  upload: (file) => uploadFile("/research/files", file),
  papers: (filters) => api.get(`/research/papers${qs(filters)}`),
  paper: (id) => api.get(`/research/papers/${id}`),
  create: (body) => api.post("/research/papers", body),
  update: (id, body) => api.put(`/research/papers/${id}`, body),
  remove: (id, reason) => api.delete(`/research/papers/${id}${qs({ reason })}`),
  setVisibility: (id, visibility) => api.post(`/research/papers/${id}/visibility`, { visibility }),
  newLink: (id) => api.post(`/research/papers/${id}/new-link`, {}),
  setAllVisibility: (visibility) => api.post("/research/my/visibility", { visibility }),
  setPage: (body) => api.put("/research/my/page", body),
  block: (id, reason) => api.post(`/research/papers/${id}/block`, { reason }),
  unblock: (id) => api.post(`/research/papers/${id}/unblock`, {}),
  file: (id, download) => `/research/papers/${id}/file${download ? "?download=1" : ""}`,
  platform: (filters) => api.get(`/research/platform/papers${qs(filters)}`),
  platformInstitutions: () => api.get("/research/platform/institutions"),
  like: (id, on) => (on ? api.put(`/research/papers/${id}/like`, {}) : api.delete(`/research/papers/${id}/like`)),
  rate: (id, rating) => (rating ? api.put(`/research/papers/${id}/rating`, { rating }) : api.delete(`/research/papers/${id}/rating`)),
  comments: (id) => api.get(`/research/papers/${id}/comments`),
  addComment: (id, body, parentId) => api.post(`/research/papers/${id}/comments`, { body, parentId }),
  editComment: (commentId, body) => api.put(`/research/comments/${commentId}`, { body }),
  removeComment: (commentId) => api.delete(`/research/comments/${commentId}`),
  hideComment: (commentId, reason) => api.post(`/research/comments/${commentId}/hide`, { reason }),
  showComment: (commentId) => api.post(`/research/comments/${commentId}/show`, {}),
  // Calls for collaborators.
  calls: (filters) => api.get(`/research/calls${qs(filters)}`),
  call: (id, view) => api.get(`/research/calls/${id}${view ? "?view=1" : ""}`),
  createCall: (body) => api.post("/research/calls", body),
  updateCall: (id, body) => api.put(`/research/calls/${id}`, body),
  removeCall: (id, reason) => api.delete(`/research/calls/${id}${qs({ reason })}`),
  setCallStatus: (id, status) => api.post(`/research/calls/${id}/status`, { status }),
  blockCall: (id, reason) => api.post(`/research/calls/${id}/block`, { reason }),
  unblockCall: (id) => api.post(`/research/calls/${id}/unblock`, {}),
  joinCall: (id, note) => api.put(`/research/calls/${id}/join`, { note }),
  leaveCall: (id) => api.delete(`/research/calls/${id}/join`),
  callInterests: (id) => api.get(`/research/calls/${id}/interests`),
  decideInterest: (id, userId, status) => api.post(`/research/calls/${id}/interests/${userId}`, { status }),
  callComments: (id) => api.get(`/research/calls/${id}/comments`),
  addCallComment: (id, body, parentId) => api.post(`/research/calls/${id}/comments`, { body, parentId }),
  editCallComment: (commentId, body) => api.put(`/research/call-comments/${commentId}`, { body }),
  removeCallComment: (commentId) => api.delete(`/research/call-comments/${commentId}`),
  hideCallComment: (commentId, reason) => api.post(`/research/call-comments/${commentId}/hide`, { reason }),
  showCallComment: (commentId) => api.post(`/research/call-comments/${commentId}/show`, {}),
  people: (filters) => api.get(`/research/access${qs(filters)}`),
  setRights: (body) => api.post("/research/access/rights", body),
  blockPerson: (userId, scope, reason) => api.post(`/research/access/${userId}/block`, { scope, reason }),
  unblockPerson: (userId, scope) => api.delete(`/research/access/${userId}/block/${scope}`),
};

export const publicPaperFileUrl = (token, download = false) => `${BASE}/public/research/p/${encodeURIComponent(token)}/file${download ? "?download=1" : ""}`;

export const PAPER_TYPES = ["RESEARCH_PAPER", "JOURNAL_ARTICLE", "CONFERENCE_PAPER", "THESIS", "DISSERTATION", "REVIEW", "CASE_STUDY", "PREPRINT",
  "TECHNICAL_REPORT", "PROJECT_REPORT", "BOOK_CHAPTER", "POSTER", "OTHER"];
export const PAPER_ACCEPT = ".pdf,.docx,.pptx";

// Links that open the poster's email or WhatsApp with a first line already written.
export const mailLink = (email, topic) => `mailto:${email}?subject=${encodeURIComponent(`About your research post: ${topic}`)}`;
export const whatsappLink = (number, name, topic) =>
  `https://wa.me/${number}?text=${encodeURIComponent(`Hello ${name}, I saw your research post "${topic}" and would like to work with you.`)}`;
export const showPhone = (digits) => (digits?.startsWith("880") && digits.length === 13 ? `+880 ${digits.slice(3, 7)}-${digits.slice(7)}` : digits ? `+${digits}` : "");
