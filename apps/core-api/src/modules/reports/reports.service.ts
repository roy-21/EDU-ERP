import { createHash, randomBytes } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { SheetColumn, writeCsv, writeXlsx } from "../../utils/spreadsheet";
import { fail, oneOf, text, todayBd } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, permissionsOfUser } from "../identity/identity.service";
import { Column, DATASETS, Dataset, Filter, Measure, PRESETS, Spec } from "./reports.catalog";

// Runs a report. The client names datasets, columns and operators only from the catalogue; values
// always go to the database as parameters.

const SCREEN_ROWS = 1000, FILE_ROWS = 50_000;
const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const FN_LABEL = { count: "Number", sum: "Total", avg: "Average", min: "Lowest", max: "Highest" } as const;
const NUMERIC = ["number", "money", "percent"];
const quote = (key: string) => `d."${key}"`;

const datasetFor = (permissions: string[], key: string): Dataset => {
  const dataset = DATASETS.find((item) => item.key === key);
  if (!dataset) return fail(400, "This kind of report does not exist.");
  if (!permissions.includes(dataset.needs)) return fail(403, `You do not have permission to see ${dataset.label.toLowerCase()}.`);
  return dataset;
};
const columnOf = (dataset: Dataset, key: string): Column => dataset.columns.find((item) => item.key === key) || fail(400, `${dataset.label} have no column "${String(key).slice(0, 40)}".`);
const groupOf = (dataset: Dataset, given: string) => {
  const [key, part] = String(given).split(":");
  const column = columnOf(dataset, key);
  if (part && (column.type !== "date" || !["month", "year"].includes(part))) fail(400, "Only a date can be grouped by month or year.");
  return { key: part ? `${key}_${part}` : key, label: part ? `${column.label}, ${part}` : column.label, type: part ? ("text" as const) : column.type, sql: part ? `TO_CHAR(${quote(key)}, '${part === "month" ? "YYYY-MM" : "YYYY"}')` : quote(key) };
};

const filterSql = (dataset: Dataset, filter: Filter, params: unknown[]): string => {
  const column = columnOf(dataset, filter?.key), at = quote(column.key), raw = String(filter.value ?? "").slice(0, 300);
  const op = oneOf(filter.op, "Filter", ["eq", "ne", "contains", "gte", "lte", "in", "empty", "filled", "last"] as const);
  if (op === "empty") return `COALESCE(${at}::text, '') = ''`;
  if (op === "filled") return `COALESCE(${at}::text, '') <> ''`;
  if (!raw.trim()) return "TRUE";
  const add = (value: unknown) => `$${params.push(value)}`;
  if (op === "contains") return `${at}::text ILIKE '%' || ${add(raw.trim().replace(/[%_\\]/g, "\\$&"))} || '%'`;
  if (op === "last") {
    const days = Number(raw);
    if (column.type !== "date" || !Number.isInteger(days) || days < 1 || days > 3660) return fail(400, "Give a number of days for a date.");
    return `${at} > ${add(todayBd())}::date - ${days}`;
  }
  if (op === "in") return `${at}::text = ANY(${add(raw.split("|").slice(0, 100))})`;
  if (NUMERIC.includes(column.type)) {
    if (!Number.isFinite(Number(raw))) return fail(400, `${column.label} must be a number.`);
    return `${at} ${{ eq: "=", ne: "<>", gte: ">=", lte: "<=" }[op]} ${add(Number(raw))}::numeric`;
  }
  if (column.type === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) return fail(400, `${column.label} must be a date.`);
    return `${at} ${{ eq: "=", ne: "<>", gte: ">=", lte: "<=" }[op]} ${add(raw)}::date`;
  }
  if (op === "ne") return `${at}::text IS DISTINCT FROM ${add(raw)}`;
  return `${at}::text ${{ eq: "=", gte: ">=", lte: "<=" }[op]} ${add(raw)}`;
};

// The part of a report's description that may be kept or run; everything unknown is refused here.
export const cleanSpec = (permissions: string[], given: any): Spec => {
  const dataset = datasetFor(permissions, String(given?.dataset || ""));
  const list = (value: unknown, most: number) => (Array.isArray(value) ? value.slice(0, most) : []);
  const groupBy = list(given.groupBy, 4).map(String), measures = list(given.measures, 6) as Measure[];
  groupBy.forEach((key) => groupOf(dataset, key));
  measures.forEach((item) => {
    oneOf(item?.fn, "Calculation", ["count", "sum", "avg", "min", "max"] as const);
    if (item.fn !== "count" && !NUMERIC.includes(columnOf(dataset, String(item.key)).type)) fail(400, `${columnOf(dataset, String(item.key)).label} is not a number.`);
    if (item.fn === "sum" && columnOf(dataset, String(item.key)).type === "percent") fail(400, "A percentage cannot be added up. Use the average.");
  });
  const columns = [...new Set(list(given.columns, 30).map(String))];
  columns.forEach((key) => columnOf(dataset, key));
  const filters = list(given.filters, 20).map((item: any) => ({ key: String(item?.key), op: String(item?.op), value: item?.value === undefined || item?.value === null ? "" : String(item.value).slice(0, 300) }));
  filters.forEach((item) => filterSql(dataset, item, []));
  return { dataset: dataset.key, columns, filters, groupBy, measures, ...(given.sort?.key ? { sort: { key: String(given.sort.key).slice(0, 60), desc: given.sort.desc === true } } : {}), ...(Number.isInteger(given.top) && given.top > 0 && given.top <= SCREEN_ROWS ? { top: given.top } : {}) };
};

export const reportsService = {
  catalog(permissions: string[]) {
    const datasets = DATASETS.filter((item) => permissions.includes(item.needs));
    return { datasets: datasets.map(({ key, label, columns }) => ({ key, label, columns })), presets: PRESETS.filter((item) => datasets.some((dataset) => dataset.key === item.spec.dataset)) };
  },

  async run(institutionId: string, permissions: string[], given: any, limit = SCREEN_ROWS) {
    const spec = cleanSpec(permissions, given), dataset = datasetFor(permissions, spec.dataset);
    const params: unknown[] = [institutionId];
    if (dataset.load) params.push(JSON.stringify(await dataset.load(institutionId)));
    const where = (spec.filters || []).map((filter) => filterSql(dataset, filter, params)).join(" AND ") || "TRUE";
    const grouped = Boolean(spec.groupBy?.length || spec.measures?.length);
    const groups = (spec.groupBy || []).map((key) => groupOf(dataset, key));
    const measures = (spec.measures?.length ? spec.measures : [{ fn: "count" } as Measure]).map((item) => {
      const column = item.fn === "count" ? null : columnOf(dataset, String(item.key));
      return { key: item.fn === "count" ? "count" : `${item.fn}_${item.key}`, label: column ? `${FN_LABEL[item.fn]}: ${column.label}` : FN_LABEL.count, type: column?.type || ("number" as const), adds: item.fn === "count" || item.fn === "sum", sql: column ? `ROUND(${item.fn.toUpperCase()}(${quote(column.key)})::numeric, 2)` : "COUNT(*)::int" };
    });
    const shown = grouped ? [...groups, ...measures] : (spec.columns?.length ? spec.columns : dataset.columns.slice(0, 8).map((item) => item.key)).map((key) => { const column = columnOf(dataset, key); return { ...column, sql: quote(key) }; });
    const sortAt = shown.findIndex((item) => item.key === spec.sort?.key);
    const order = sortAt >= 0 ? `${sortAt + 1} ${spec.sort?.desc ? "DESC" : "ASC"} NULLS LAST` : groups.length ? groups.map((_, index) => index + 1).join(", ") : "1";
    const sql = `SELECT ${shown.map((item) => `${item.sql} AS "${item.key}"`).join(", ")} FROM (${dataset.sql}) d WHERE ${where} ${grouped && groups.length ? `GROUP BY ${groups.map((_, index) => index + 1).join(", ")}` : ""}`;
    // "The five lowest" is the whole answer, not the start of a longer one.
    const { rows } = await postgresService.query(`${sql} ORDER BY ${order} LIMIT ${spec.top || limit + 1}`, params);
    const truncated = !spec.top && rows.length > limit;
    const total = truncated ? (await postgresService.query(`SELECT COUNT(*)::int AS n FROM (${sql}) x`, params)).rows[0].n : rows.length;
    const table = rows.slice(0, limit).map((row: any) => shown.map((item) => { const value = row[item.key]; return value === null || value === undefined ? null : NUMERIC.includes(item.type) ? Number(value) : String(value); }));
    // Sums only where a sum means something, and only of everything.
    const totals = truncated || spec.top || !table.length ? null : shown.map((item: any, index) => ((grouped ? item.adds : item.type === "money") ? Math.round(table.reduce((sum: number, row: any) => sum + (row[index] || 0), 0) * 100) / 100 : null));
    return { columns: shown.map(({ key, label, type }) => ({ key, label, type })), rows: table, total, truncated, totals: totals?.some((value) => value !== null) ? totals : null };
  },

  async file(actor: Actor, body: any) {
    const format = oneOf(body?.format, "File", ["csv", "xlsx"] as const), title = text(body?.title, "Title", 120) || "Report";
    const result = await this.run(actor.institutionId, actor.permissions, body?.spec, FILE_ROWS);
    await audit(postgresService, actor, "report.export", "report", String(body?.spec?.dataset), `Saved "${title}" as ${format}, ${result.rows.length} rows.`);
    const columns: SheetColumn[] = result.columns;
    return { fileName: `${title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "report"}-${todayBd()}.${format}`, mimeType: format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", content: format === "csv" ? writeCsv(columns, result.rows) : writeXlsx(title, columns, result.rows), download: true };
  },

  // What a choice column holds, for its filter.
  async values(institutionId: string, permissions: string[], key: string, columnKey: string): Promise<string[]> {
    const dataset = datasetFor(permissions, key), column = columnOf(dataset, columnKey);
    if (column.type !== "choice" && column.type !== "number") return [];
    const params: unknown[] = [institutionId];
    if (dataset.load) params.push(JSON.stringify(await dataset.load(institutionId)));
    return (await postgresService.query(`SELECT DISTINCT ${quote(column.key)}::text AS v FROM (${dataset.sql}) d WHERE ${quote(column.key)} IS NOT NULL AND ${quote(column.key)}::text <> '' ORDER BY 1 LIMIT 300`, params)).rows.map((row: any) => row.v);
  },

  // ---- Reports people keep -------------------------------------------------------------
  async saved(actor: Actor) {
    const { rows } = await postgresService.query("SELECT r.*, u.full_name AS owner FROM rpt_saved r LEFT JOIN erp_users u ON u.id = r.owner_id WHERE r.institution_id = $1 AND (r.owner_id = $2 OR r.is_shared) ORDER BY r.title", [actor.institutionId, actor.userId]);
    return rows.filter((row: any) => { const dataset = DATASETS.find((item) => item.key === row.spec.dataset); return dataset && actor.permissions.includes(dataset.needs); })
      .map((row: any) => ({ id: row.id, title: row.title, spec: row.spec, isShared: row.is_shared, owner: row.owner || "", isMine: row.owner_id === actor.userId, hasFeed: Boolean(row.feed_hash), feedSeenAt: toIso(row.feed_seen_at), updatedAt: toIso(row.updated_at) }));
  },
  async own(actor: Actor, id: string) {
    const { rows: [row] } = await postgresService.query("SELECT * FROM rpt_saved WHERE institution_id = $1 AND id = $2 AND owner_id = $3", [actor.institutionId, id, actor.userId]);
    return row || fail(404, "Report not found. Only the person who saved a report can change it.");
  },
  async save(actor: Actor, id: string | null, body: any) {
    const title = text(body?.title, "Title", 120, true), spec = cleanSpec(actor.permissions, body?.spec);
    const key = id || newId();
    if (id) {
      await this.own(actor, id);
      await postgresService.query("UPDATE rpt_saved SET title = $2, spec = $3, is_shared = $4, updated_at = NOW() WHERE id = $1", [id, title, JSON.stringify(spec), body?.isShared === true]);
    } else await postgresService.query("INSERT INTO rpt_saved (id, institution_id, owner_id, title, spec, is_shared) VALUES ($1, $2, $3, $4, $5, $6)", [key, actor.institutionId, actor.userId, title, JSON.stringify(spec), body?.isShared === true]);
    await audit(postgresService, actor, "report.save", "report", key, `Saved the report "${title}".`);
    return (await this.saved(actor)).find((item: any) => item.id === key);
  },
  async remove(actor: Actor, id: string) {
    const row = await this.own(actor, id);
    await postgresService.query("DELETE FROM rpt_saved WHERE id = $1", [id]);
    await audit(postgresService, actor, "report.delete", "report", id, `Deleted the report "${row.title}".`);
    return { id };
  },

  // An address Power BI or a spreadsheet reads the report from. The key is shown once, and the feed
  // works only while the person who made it may still see the data.
  async feed(actor: Actor, id: string, body: any) {
    const row = await this.own(actor, id), key = body?.remove === true ? "" : randomBytes(24).toString("base64url");
    await postgresService.query("UPDATE rpt_saved SET feed_hash = $2, feed_seen_at = NULL WHERE id = $1", [id, key ? hash(key) : null]);
    await audit(postgresService, actor, "report.feed", "report", id, key ? `Made a data address for "${row.title}".` : `Closed the data address of "${row.title}".`);
    return { key };
  },
  async readFeed(key: string, format: string) {
    const { rows: [row] } = await postgresService.query("UPDATE rpt_saved SET feed_seen_at = NOW() WHERE feed_hash = $1 RETURNING *", [hash(key)]);
    if (!row) return fail(404, "This address is not valid any more.");
    const permissions = await permissionsOfUser(row.institution_id, row.owner_id);
    if (!permissions?.includes("reports.read") || !permissions.includes("reports.create")) return fail(403, "The person who made this address may not see these reports any more.");
    const result = await this.run(row.institution_id, permissions, row.spec, FILE_ROWS);
    if (format === "json") return { json: result.rows.map((line: any[]) => Object.fromEntries(result.columns.map((column, index) => [column.label, line[index]]))) };
    return { csv: writeCsv(result.columns, result.rows) };
  },
};
