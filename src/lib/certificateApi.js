import api from "./api";
import { openBlob, saveBlob, uploadFile } from "./libraryApi";

const qs = (params) => {
  const text = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== "")).toString();
  return text ? `?${text}` : "";
};

// Module 21: certificates.
export const certificateApi = {
  summary: () => api.get("/certificates/summary"),
  list: (filters) => api.get(`/certificates${qs(filters)}`),
  get: (id) => api.get(`/certificates/${id}`),
  make: (body) => api.post("/certificates", body),
  revoke: (id, reason) => api.post(`/certificates/${id}/revoke`, { reason }),
  cancel: (id, reason) => api.post(`/certificates/${id}/cancel`, { reason }),
  templates: () => api.get("/certificates/templates"),
  saveTemplate: (id, body) => (id ? api.put(`/certificates/templates/${id}`, body) : api.post("/certificates/templates", body)),
  deleteTemplate: (id) => api.delete(`/certificates/templates/${id}`),
  addReadyMade: () => api.post("/certificates/templates/ready-made", {}),
  signatories: () => api.get("/certificates/signatories"),
  accounts: () => api.get("/certificates/signatories/accounts"),
  saveSignatory: (id, body) => (id ? api.put(`/certificates/signatories/${id}`, body) : api.post("/certificates/signatories", body)),
  sections: () => api.get("/certificates/sections"),
  people: (filters) => api.get(`/certificates/people${qs(filters)}`),
  toSign: () => api.get("/certificates/to-sign"),
  sign: (ids) => api.post("/certificates/sign", { ids }),
  check: (code, viaQr) => api.get(`/public/certificates/${encodeURIComponent(code)}${viaQr ? "?q=1" : ""}`),
  mine: (student) => api.get(`/portal/certificates${qs({ student })}`),
  mineOne: (id, student) => api.get(`/portal/certificates/${id}${qs({ student })}`),
};

// Module 22: documents and their versions.
export const documentApi = {
  summary: () => api.get("/documents/summary"),
  list: (filters) => api.get(`/documents${qs(filters)}`),
  get: (id) => api.get(`/documents/${id}`),
  owners: (kind, search) => api.get(`/documents/owners${qs({ kind, search })}`),
  create: (details, file) => uploadFile(`/documents${qs(details)}`, file),
  update: (id, body) => api.put(`/documents/${id}`, body),
  addVersion: (id, file, note) => uploadFile(`/documents/${id}/versions${qs({ note })}`, file),
  restore: (id, version) => api.post(`/documents/${id}/versions/${version}/restore`, {}),
  archive: (id, body) => api.post(`/documents/${id}/archive`, body),
  remove: (id) => api.delete(`/documents/${id}`),
  open: (id, version, name) => openBlob(`/documents/${id}/file${qs({ version })}`, name),
  save: (id, version, name) => saveBlob(`/documents/${id}/file${qs({ version })}`, name),
  mine: (student) => api.get(`/portal/documents${qs({ student })}`),
  openMine: (id, name, student) => openBlob(`/portal/documents/${id}/file${qs({ student })}`, name),
};
