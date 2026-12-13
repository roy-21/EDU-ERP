import api from "./api";
import { saveFile } from "./paper";

// Modules 24 and 30: reports over the institution's own data, and sheets that come in.
const BASE = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";

export const reportsApi = {
  catalog: () => api.get("/reports/catalog"),
  run: (spec) => api.post("/reports/run", { spec }),
  values: (dataset, column) => api.get(`/reports/values/${dataset}/${column}`),
  saved: () => api.get("/reports/saved"),
  save: (id, body) => (id ? api.put(`/reports/saved/${id}`, body) : api.post("/reports/saved", body)),
  remove: (id) => api.delete(`/reports/saved/${id}`),
  feed: (id, remove = false) => api.post(`/reports/saved/${id}/feed`, { remove }),
  feedUrl: (key, format) => `${BASE}/public/reports/${key}.${format}`,
  // Every row, up to 50,000, as a file made by the server.
  file: async (spec, title, format) => {
    const res = await fetch(`${BASE}/reports/file`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("erp_access_token") || ""}` }, body: JSON.stringify({ spec, title, format }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The file could not be made.");
    saveFile(await res.blob(), `${title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "report"}.${format}`);
  },
};

export const importsApi = {
  kinds: () => api.get("/imports/kinds"),
  list: () => api.get("/imports"),
  get: (id) => api.get(`/imports/${id}`),
  start: (id) => api.post(`/imports/${id}/start`, {}),
};
