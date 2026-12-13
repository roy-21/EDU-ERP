import { api } from "./api";

// Module 9 (Library): the catalogue, copies, the desk, reservations, fines, the digital library,
// stock checks and reports for staff; the portal's library for students; the public repository.

const BASE = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";
const qs = (params = {}) => {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== "");
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : "";
};

const authHeaders = () => {
  const token = typeof window !== "undefined" ? localStorage.getItem("erp_access_token") : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const failOf = async (res) => {
  const body = await res.json().catch(() => ({}));
  const error = new Error(body.error || `HTTP ${res.status}`);
  error.status = res.status;
  return error;
};

// Sends a file's bytes as they are (large e-books would not fit in JSON).
export const uploadFile = async (path, file) => {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
    body: file,
  });
  if (!res.ok) throw await failOf(res);
  return (await res.json()).data;
};

// A file or PDF from the API, as a Blob.
export const fetchBlob = async (path) => {
  const res = await fetch(`${BASE}${path}`, { headers: authHeaders(), cache: "no-store" });
  if (!res.ok) throw await failOf(res);
  return res.blob();
};

// Opens a file from the API in a new tab, or saves it when the browser blocks the tab.
export const openBlob = async (path, fileName = "file") => {
  const blob = await fetchBlob(path);
  const url = URL.createObjectURL(blob);
  const tab = window.open(url, "_blank", "noopener");
  if (!tab) saveUrl(url, fileName);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export const saveBlob = async (path, fileName) => {
  const url = URL.createObjectURL(await fetchBlob(path));
  saveUrl(url, fileName);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

const saveUrl = (url, fileName) => {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
};

export const publicFileUrl = (code, id, download = false) => `${BASE}/public/library/${encodeURIComponent(code)}/items/${id}/file${download ? "?download=1" : ""}`;
export const oaiUrl = (code) => `${BASE}/public/library/${encodeURIComponent(code)}/oai?verb=Identify`;

// Ratings, reviews, the shelf and "reading now" for any title on the platform (kind BOOK or DIGITAL).
// The same calls exist for staff (/library) and students (/portal/library).
const engagementOf = (prefix) => ({
  view: (kind, id) => api.get(`${prefix}/engagement/${kind}/${id}`),
  save: (kind, id) => api.put(`${prefix}/engagement/${kind}/${id}/save`, {}),
  unsave: (kind, id) => api.delete(`${prefix}/engagement/${kind}/${id}/save`),
  review: (kind, id, body) => api.put(`${prefix}/engagement/${kind}/${id}/review`, body),
  unreview: (kind, id) => api.delete(`${prefix}/engagement/${kind}/${id}/review`),
  ping: (id, session, leaving = false) => api.post(`${prefix}/engagement/DIGITAL/${id}/ping`, { session, leaving }),
  file: (id, download) => `${prefix}/engagement/DIGITAL/${id}/file${download ? "?download=1" : ""}`,
  bookImage: (bookId, imageId) => `${prefix}/engagement/BOOK/${bookId}/images/${imageId}`,
  books: (filters) => api.get(`${prefix}/platform/books${qs(filters)}`),
  shelf: () => api.get(`${prefix}/shelf`),
  signedIn: true,
});

const publicJson = async (path, options = {}) => {
  const res = await fetch(`${BASE}${path}`, { cache: "no-store", ...options });
  if (!res.ok) throw await failOf(res);
  return (await res.json()).data;
};

export const lib = {
  summary: () => api.get("/library/summary"),
  settings: () => api.get("/library/settings"),
  saveSettings: (body) => api.put("/library/settings", body),
  reports: () => api.get("/library/reports"),
  publicInfo: () => api.get("/library/public-info"),
  runJobs: () => api.post("/library/jobs/run", {}),

  books: (filters) => api.get(`/library/books${qs(filters)}`),
  categories: () => api.get("/library/categories"),
  locations: () => api.get("/library/locations"),
  // The titles in one place. Empty parts are sent too: they mean "not recorded".
  booksAt: ({ room, shelf, locker }) => api.get(`/library/books?${new URLSearchParams({ room, shelf, locker }).toString()}`),
  book: (id) => api.get(`/library/books/${id}`),
  createBook: (body) => api.post("/library/books", body),
  updateBook: (id, body) => api.put(`/library/books/${id}`, body),
  removeBook: (id) => api.delete(`/library/books/${id}`),
  importBooks: (rows) => api.post("/library/books/import", { rows }),
  isbn: (isbn) => api.get(`/library/isbn/${encodeURIComponent(isbn)}`),
  addCopies: (id, body) => api.post(`/library/books/${id}/copies`, body),
  uploadBookImage: (id, file, kind, caption) => uploadFile(`/library/books/${id}/images${qs({ kind, caption })}`, file),
  updateBookImage: (id, imageId, body) => api.put(`/library/books/${id}/images/${imageId}`, body),
  removeBookImage: (id, imageId) => api.delete(`/library/books/${id}/images/${imageId}`),
  copy: (code) => api.get(`/library/copies/${encodeURIComponent(code)}`),
  updateCopy: (id, body) => api.put(`/library/copies/${id}`, body),

  member: (type, no) => api.get(`/library/members/${type}/${encodeURIComponent(no)}`),
  scan: (body) => api.post("/library/scan", body),
  gate: (body) => api.post("/library/gate", body),
  scans: (filters) => api.get(`/library/scans${qs(filters)}`),
  ticket: (no) => api.get(`/library/tickets/${encodeURIComponent(no.trim())}`),
  collectTicket: (no) => api.post(`/library/tickets/${encodeURIComponent(no.trim())}/collect`, {}),
  returnTicket: (no, body = {}) => api.post(`/library/tickets/${encodeURIComponent(no.trim())}/return`, body),

  loans: (filters) => api.get(`/library/loans${qs(filters)}`),
  issue: (body) => api.post("/library/loans", body),
  renew: (id) => api.post(`/library/loans/${id}/renew`, {}),
  giveBack: (id, body = {}) => api.post(`/library/loans/${id}/return`, body),
  lost: (id, body = {}) => api.post(`/library/loans/${id}/lost`, body),
  settleFine: (id, action, note) => api.post(`/library/loans/${id}/fine`, { action, note }),
  receipt: (id) => `/library/loans/${id}/receipt.pdf`,
  onlinePayments: () => api.get("/library/online-payments"),
  verifyPayment: (id) => api.post(`/library/online-payments/${id}/verify`, {}),
  paymentReceipt: (id) => `/library/online-payments/${id}/receipt.pdf`,
  bkashConfig: () => api.get("/library/bkash/config"),
  saveBkash: (body) => api.put("/library/bkash/config", body),
  testBkash: () => api.post("/library/bkash/test", {}),
  payMyFines: (loanIds) => api.post("/library/me/fines/pay", { loanIds }),
  myPayments: () => api.get("/library/me/payments"),
  myReceipt: (id) => `/library/me/loans/${id}/receipt.pdf`,
  myPaymentReceipt: (id) => `/library/me/payments/${id}/receipt.pdf`,

  holds: (filters) => api.get(`/library/holds${qs(filters)}`),
  placeHold: (body) => api.post("/library/holds", body),
  cancelHold: (id) => api.post(`/library/holds/${id}/cancel`, {}),

  me: () => api.get("/library/me"),
  myHold: (bookId) => api.post("/library/me/holds", { bookId }),
  myCancel: (id) => api.post(`/library/me/holds/${id}/cancel`, {}),
  myRenew: (id) => api.post(`/library/me/loans/${id}/renew`, {}),

  stockChecks: () => api.get("/library/stock-checks"),
  startStock: (body) => api.post("/library/stock-checks", body),
  stockCheck: (id) => api.get(`/library/stock-checks/${id}`),
  stockScan: (id, body) => api.post(`/library/stock-checks/${id}/scan`, body),
  closeStock: (id, markMissing) => api.post(`/library/stock-checks/${id}/close`, { markMissing }),

  upload: (file) => uploadFile("/library/files", file),
  digital: (filters) => api.get(`/library/digital${qs(filters)}`),
  digitalItem: (id) => api.get(`/library/digital/${id}`),
  createDigital: (body) => api.post("/library/digital", body),
  updateDigital: (id, body) => api.put(`/library/digital/${id}`, body),
  reviewDigital: (id, decision, note) => api.post(`/library/digital/${id}/review`, { decision, note }),
  removeDigital: (id) => api.delete(`/library/digital/${id}`),
  borrowDigital: (id) => api.post(`/library/digital/${id}/borrow`, {}),
  returnDigital: (id) => api.post(`/library/digital/${id}/return`, {}),
  digitalFile: (id, download) => `/library/digital/${id}/file${download ? "?download=1" : ""}`,
  labels: (params) => `/library/labels.pdf${qs(params)}`,
  engagement: { ...engagementOf("/library"), moderate: (id, status, reason) => api.post(`/library/reviews/${id}/moderate`, { status, reason }) },
  reviews: (filters) => api.get(`/library/reviews${qs(filters)}`),
  moderate: (id, status, reason) => api.post(`/library/reviews/${id}/moderate`, { status, reason }),
  cards: (params) => `/library/cards.pdf${qs(params)}`,
};

// The student portal's library. A guardian may read the overview of a ward (?student=).
export const portalLib = {
  overview: (student) => api.get(`/portal/library/overview${qs({ student })}`),
  catalogue: (filters) => api.get(`/portal/library/catalogue${qs(filters)}`),
  categories: () => api.get("/portal/library/categories"),
  book: (id) => api.get(`/portal/library/books/${id}`),
  recommendations: () => api.get("/portal/library/recommendations"),
  hold: (bookId) => api.post("/portal/library/holds", { bookId }),
  cancelHold: (id) => api.post(`/portal/library/holds/${id}/cancel`, {}),
  renew: (id) => api.post(`/portal/library/loans/${id}/renew`, {}),
  borrow: (code, source) => api.post("/portal/library/borrow", { code, source }),
  upload: (file) => uploadFile("/portal/library/files", file),
  digital: (filters) => api.get(`/portal/library/digital${qs(filters)}`),
  digitalItem: (id) => api.get(`/portal/library/digital/${id}`),
  submit: (body) => api.post("/portal/library/digital", body),
  updateSubmission: (id, body) => api.put(`/portal/library/digital/${id}`, body),
  removeSubmission: (id) => api.delete(`/portal/library/digital/${id}`),
  borrowDigital: (id) => api.post(`/portal/library/digital/${id}/borrow`, {}),
  returnDigital: (id) => api.post(`/portal/library/digital/${id}/return`, {}),
  digitalFile: (id, download) => `/portal/library/digital/${id}/file${download ? "?download=1" : ""}`,
  engagement: engagementOf("/portal/library"),
  payFines: (loanIds) => api.post("/portal/library/fines/pay", { loanIds }),
  payments: () => api.get("/portal/library/payments"),
  receipt: (id) => `/portal/library/loans/${id}/receipt.pdf`,
  paymentReceipt: (id) => `/portal/library/payments/${id}/receipt.pdf`,
};

// The result of a bKash fine payment, reached with the secret from bKash's redirect.
export const paymentResult = (secret) => publicJson(`/public/library/payment/${encodeURIComponent(secret)}`);
export const paymentResultReceiptUrl = (secret) => `${BASE}/public/library/payment/${encodeURIComponent(secret)}/receipt.pdf`;

export const publicLib = {
  items: async (code, filters) => {
    const res = await fetch(`${BASE}/public/library/${encodeURIComponent(code)}/items${qs(filters)}`, { cache: "no-store" });
    if (!res.ok) throw await failOf(res);
    return (await res.json()).data;
  },
  item: async (code, id) => {
    const res = await fetch(`${BASE}/public/library/${encodeURIComponent(code)}/items/${id}`, { cache: "no-store" });
    if (!res.ok) throw await failOf(res);
    return (await res.json()).data;
  },
};

// What anyone may see without signing in: counts and reviews (no names), and "reading now".
export const publicEngagement = {
  view: (kind, id) => publicJson(`/public/library/engagement/${kind}/${id}`),
  ping: (id, session, leaving = false) => publicJson(`/public/library/engagement/DIGITAL/${id}/ping`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session, leaving }), keepalive: leaving }),
  signedIn: false,
};

// The platform-wide library: public e-books and repository items of every institution, open to
// anyone. Printed books are listed through the signed-in clients (engagement.books).
export const platformLib = {
  institutions: () => publicJson("/public/library/platform/institutions"),
  items: (filters) => publicJson(`/public/library/platform/items${qs(filters)}`),
};

export const BOOK_TYPES = ["TEXTBOOK", "REFERENCE", "ACADEMIC", "RESEARCH", "FICTION", "NON_FICTION", "BIOGRAPHY", "CHILDREN", "RELIGIOUS", "DICTIONARY", "JOURNAL", "MAGAZINE", "THESIS", "OTHER"];
export const IMAGE_KINDS = [["COVER", "Cover"], ["BACK_COVER", "Back cover"], ["TITLE_PAGE", "Title page"], ["CONTENTS", "Contents / index"], ["SAMPLE_PAGE", "Sample page"], ["OTHER", "Other"]];
export const MAX_BOOK_IMAGES = 5;
export const MAX_BOOK_IMAGE_MB = 5;
// Where a printed title is kept, in one line.
export const placeOf = (book) => [book.room, book.shelf && `Shelf ${book.shelf}`, book.locker && `Locker ${book.locker}`].filter(Boolean).join(" · ");

export const ITEM_TYPES = {
  EBOOK: ["BOOK", "TEXTBOOK", "REFERENCE", "JOURNAL", "MAGAZINE", "AUDIOBOOK", "VIDEO", "OTHER"],
  REPOSITORY: ["THESIS", "DISSERTATION", "RESEARCH_PAPER", "JOURNAL_ARTICLE", "CONFERENCE_PAPER", "PROJECT_REPORT", "QUESTION_PAPER", "SYLLABUS", "LECTURE_NOTE", "REPORT", "POLICY", "OTHER"],
};

export const sizeOf = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
export const ACCEPT = ".pdf,.epub,.docx,.pptx,.mp3,.mp4,.jpg,.jpeg,.png";
