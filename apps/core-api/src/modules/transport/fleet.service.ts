import { createHash, randomBytes } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { amount, date, fail, inTx, one, oneOf, phone, text, todayBd, whole } from "../academics/academics.common";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";

// Buses, drivers, and routes with their stops and times.

export const BUS_PAPERS = [["insurance_until", "Insurance"], ["fitness_until", "Fitness certificate"], ["tax_until", "Tax token"], ["permit_until", "Route permit"]] as const;
const BUS_KINDS = ["BUS", "MINIBUS", "MICROBUS", "OTHER"] as const;
export const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");
const inThirtyDays = () => new Date(Date.now() + 6 * 3_600_000 + 30 * 86_400_000).toISOString().slice(0, 10);

const coordinate = (value: unknown, label: string, most: number): number | null => {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > most) fail(400, `${label} is not a place on the map.`);
  return number;
};
const clock = (value: unknown, label: string): string | null => {
  const given = text(value, label, 8);
  if (!given) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d(:\d\d)?$/.test(given)) fail(400, `${label} must be a time like 07:30.`);
  return given.slice(0, 5);
};

// ---- Buses ----------------------------------------------------------------------------

const busFromRow = (row: any) => {
  const today = todayBd(), soon = inThirtyDays();
  const papers = BUS_PAPERS.map(([key, label]) => ({ key, label, until: row[key] as string | null, state: !row[key] ? "MISSING" : row[key] < today ? "EXPIRED" : row[key] <= soon ? "SOON" : "OK" }));
  return {
    id: row.id, regNo: row.reg_no, name: row.name, kind: row.kind, model: row.model, capacity: row.capacity, status: row.status, note: row.note, papers, warnings: papers.filter((item) => item.state === "EXPIRED" || item.state === "SOON").map((item) => `${item.label} ${item.state === "EXPIRED" ? "ended" : "ends"} ${item.until}`),
    routes: row.routes || "", hasDevice: Boolean(row.device_hash), deviceName: row.device_name, lastSeenAt: toIso(row.device_seen_at),
  };
};
const BUS_SELECT = "SELECT b.*, (SELECT STRING_AGG(r.name, ', ' ORDER BY r.name) FROM trn_routes r WHERE r.bus_id = b.id AND r.is_active) AS routes FROM trn_buses b";

export const busesService = {
  async list(institutionId: string) {
    return (await postgresService.query(`${BUS_SELECT} WHERE b.institution_id = $1 ORDER BY (b.status = 'RETIRED'), b.name, b.reg_no`, [institutionId])).rows.map(busFromRow);
  },
  async get(institutionId: string, id: string) {
    return busFromRow(await one(`${BUS_SELECT} WHERE b.institution_id = $1 AND b.id = $2`, [institutionId, id], "Bus not found."));
  },

  async save(actor: Actor, id: string | null, body: any) {
    const values = {
      reg_no: text(body?.regNo, "Registration number", 40, true).toUpperCase(), name: text(body?.name, "Name", 60), kind: oneOf(body?.kind, "Kind", BUS_KINDS, "BUS"), model: text(body?.model, "Model", 80), capacity: whole(body?.capacity, "Seats", 1, 200),
      status: oneOf(body?.status, "State", ["ACTIVE", "WORKSHOP", "RETIRED"] as const, "ACTIVE"), note: text(body?.note, "Note", 500),
      insurance_until: date(body?.insuranceUntil, "Insurance"), fitness_until: date(body?.fitnessUntil, "Fitness certificate"), tax_until: date(body?.taxUntil, "Tax token"), permit_until: date(body?.permitUntil, "Route permit"),
    };
    const { rows: [same] } = await postgresService.query("SELECT 1 FROM trn_buses WHERE institution_id = $1 AND reg_no = $2 AND id <> $3", [actor.institutionId, values.reg_no, id || ""]);
    if (same) fail(409, "A bus with this registration number already exists.");
    const key = id || newId(), columns = Object.keys(values);
    if (id) await this.get(actor.institutionId, id);
    await postgresService.query(id
      ? `UPDATE trn_buses SET ${columns.map((name, index) => `${name} = $${index + 3}`).join(", ")} WHERE institution_id = $1 AND id = $2`
      : `INSERT INTO trn_buses (institution_id, id, ${columns.join(", ")}) VALUES ($1, $2, ${columns.map((_, index) => `$${index + 3}`).join(", ")})`, [actor.institutionId, key, ...Object.values(values)]);
    await audit(postgresService, actor, "transport.bus", "trn_bus", key, `Saved bus ${values.reg_no} (${values.status.toLowerCase()}).`);
    return this.get(actor.institutionId, key);
  },

  // A key for a GPS device or a tracking app. It is shown once; only its fingerprint is kept.
  async setDevice(actor: Actor, id: string, body: any) {
    const bus = await this.get(actor.institutionId, id);
    const key = body?.remove === true ? "" : randomBytes(24).toString("base64url");
    await postgresService.query("UPDATE trn_buses SET device_hash = $3, device_name = $4, device_seen_at = NULL WHERE institution_id = $1 AND id = $2", [actor.institutionId, id, key ? keyHash(key) : null, key ? text(body?.name, "Device", 80) : ""]);
    await audit(postgresService, actor, "transport.device", "trn_bus", id, `${key ? "Made a new tracking key for" : "Removed the tracking key of"} ${bus.regNo}.`);
    return { ...(await this.get(actor.institutionId, id)), key };
  },
};

// ---- Drivers --------------------------------------------------------------------------

const DRIVER_SELECT = `SELECT d.*, u.username, (SELECT STRING_AGG(r.name, ', ' ORDER BY r.name) FROM trn_routes r WHERE (r.driver_id = d.id OR r.helper_id = d.id) AND r.is_active) AS routes
  FROM trn_drivers d LEFT JOIN erp_users u ON u.id = d.user_id`;
const driverFromRow = (row: any) => ({
  id: row.id, name: row.name, job: row.job, phone: row.phone || "", licenceNo: row.licence_no, licenceUntil: row.licence_until, userId: row.user_id, username: row.username || "", isActive: row.is_active, note: row.note, routes: row.routes || "",
  licenceState: row.job !== "DRIVER" ? "OK" : !row.licence_until ? "MISSING" : row.licence_until < todayBd() ? "EXPIRED" : row.licence_until <= inThirtyDays() ? "SOON" : "OK",
});

export const driversService = {
  async list(institutionId: string) {
    return (await postgresService.query(`${DRIVER_SELECT} WHERE d.institution_id = $1 ORDER BY d.is_active DESC, d.job, d.name`, [institutionId])).rows.map(driverFromRow);
  },
  // Staff accounts a driver can drive with. Students and guardians are never offered.
  async accounts(institutionId: string) {
    return (await postgresService.query("SELECT id, full_name AS name, username FROM erp_users WHERE institution_id = $1 AND status = 'ACTIVE' AND role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER', 'SUPER_ADMIN') ORDER BY full_name LIMIT 500", [institutionId])).rows;
  },

  async save(actor: Actor, id: string | null, body: any) {
    const job = oneOf(body?.job, "Job", ["DRIVER", "HELPER"] as const, "DRIVER");
    const userId = text(body?.userId, "Account", 64) || null;
    if (userId && !(await this.accounts(actor.institutionId)).some((row: any) => row.id === userId)) fail(400, "This account cannot be used for a driver.");
    const values = {
      name: text(body?.name, "Name", 150, true), job, phone: phone(body?.phone), licence_no: text(body?.licenceNo, "Licence number", 40, job === "DRIVER"), licence_until: date(body?.licenceUntil, "Licence valid until", job === "DRIVER"),
      user_id: userId, is_active: body?.isActive !== false, note: text(body?.note, "Note", 500),
    };
    const { rows: [taken] } = userId ? await postgresService.query("SELECT name FROM trn_drivers WHERE institution_id = $1 AND user_id = $2 AND id <> $3", [actor.institutionId, userId, id || ""]) : { rows: [] };
    if (taken) fail(409, `This account already belongs to ${taken.name}.`);
    const key = id || newId(), columns = Object.keys(values);
    if (id) await one("SELECT 1 FROM trn_drivers WHERE institution_id = $1 AND id = $2", [actor.institutionId, id], "Driver not found.");
    await postgresService.query(id
      ? `UPDATE trn_drivers SET ${columns.map((name, index) => `${name} = $${index + 3}`).join(", ")} WHERE institution_id = $1 AND id = $2`
      : `INSERT INTO trn_drivers (institution_id, id, ${columns.join(", ")}) VALUES ($1, $2, ${columns.map((_, index) => `$${index + 3}`).join(", ")})`, [actor.institutionId, key, ...Object.values(values)]);
    await audit(postgresService, actor, "transport.driver", "trn_driver", key, `Saved ${job.toLowerCase()} ${values.name}.`);
    return driverFromRow(await one(`${DRIVER_SELECT} WHERE d.id = $1`, [key], "Driver not found."));
  },
};

// ---- Routes ---------------------------------------------------------------------------

export const ROUTE_SELECT = `SELECT r.*, b.reg_no, b.name AS bus_name, b.capacity, b.status AS bus_status, d.name AS driver_name, d.phone AS driver_phone, h.name AS helper_name, h.phone AS helper_phone,
    (SELECT COUNT(*)::int FROM trn_passes p WHERE p.route_id = r.id AND p.status = 'ACTIVE' AND p.valid_to >= $2::date) AS passes
  FROM trn_routes r LEFT JOIN trn_buses b ON b.id = r.bus_id LEFT JOIN trn_drivers d ON d.id = r.driver_id LEFT JOIN trn_drivers h ON h.id = r.helper_id`;
export const stopsOf = async (routeIds: string[]) =>
  (await postgresService.query("SELECT * FROM trn_stops WHERE route_id = ANY($1) ORDER BY position", [routeIds])).rows.map((row: any) => ({
    id: row.id, routeId: row.route_id, name: row.name, toCampusAt: row.to_campus_at?.slice(0, 5) || null, fromCampusAt: row.from_campus_at?.slice(0, 5) || null, fare: row.fare === null ? null : toMoney(row.fare), lat: row.lat === null ? null : Number(row.lat), lng: row.lng === null ? null : Number(row.lng),
  }));
export const routeFromRow = (row: any, stops: any[]) => ({
  id: row.id, name: row.name, note: row.note, fare: toMoney(row.fare), days: row.days as number[], isActive: row.is_active, busId: row.bus_id, bus: row.reg_no ? `${row.bus_name ? `${row.bus_name}, ` : ""}${row.reg_no}` : "", busStatus: row.bus_status || "", capacity: row.capacity || 0,
  driverId: row.driver_id, driverName: row.driver_name || "", driverPhone: row.driver_phone || "", helperId: row.helper_id, helperName: row.helper_name || "", helperPhone: row.helper_phone || "", passes: row.passes, stops: stops.filter((item) => item.routeId === row.id),
});

export const routesService = {
  async list(institutionId: string, onlyActive = false) {
    const { rows } = await postgresService.query(`${ROUTE_SELECT} WHERE r.institution_id = $1 ${onlyActive ? "AND r.is_active" : ""} ORDER BY r.is_active DESC, r.name`, [institutionId, todayBd()]);
    const stops = await stopsOf(rows.map((row: any) => row.id));
    return rows.map((row: any) => routeFromRow(row, stops));
  },
  async get(institutionId: string, id: string) {
    const row = await one(`${ROUTE_SELECT} WHERE r.institution_id = $1 AND r.id = $3`, [institutionId, todayBd(), id], "Route not found.");
    return routeFromRow(row, await stopsOf([id]));
  },

  async save(actor: Actor, id: string | null, body: any) {
    const name = text(body?.name, "Name", 100, true);
    const mine = async (table: string, value: unknown, label: string) => {
      const key = text(value, label, 64) || null;
      if (key) await one(`SELECT 1 FROM ${table} WHERE institution_id = $1 AND id = $2`, [actor.institutionId, key], `${label} not found.`);
      return key;
    };
    const days = [...new Set((Array.isArray(body?.days) ? body.days : [0, 1, 2, 3, 4]).map(Number))].filter((day) => Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6) as number[];
    if (!days.length) fail(400, "Choose at least one day.");
    const values = { name, note: text(body?.note, "Note", 500), fare: amount(body?.fare ?? 0, "Monthly fare", 0), days, is_active: body?.isActive !== false, bus_id: await mine("trn_buses", body?.busId, "Bus"), driver_id: await mine("trn_drivers", body?.driverId, "Driver"), helper_id: await mine("trn_drivers", body?.helperId, "Helper") };
    const stops = (Array.isArray(body?.stops) ? body.stops : []).map((item: any, index: number) => {
      const label = `Stop ${index + 1}`;
      const lat = coordinate(item?.lat, label, 90), lng = coordinate(item?.lng, label, 180);
      if ((lat === null) !== (lng === null)) fail(400, `${label}: give both numbers of the place, or none.`);
      return { id: text(item?.id, label, 64), name: text(item?.name, label, 100, true), to: clock(item?.toCampusAt, `${label}, to campus`), from: clock(item?.fromCampusAt, `${label}, from campus`), fare: item?.fare === undefined || item?.fare === null || item?.fare === "" ? null : amount(item.fare, `${label}, fare`, 0), lat, lng };
    });
    if (stops.length < 2 || stops.length > 60) fail(400, "A route needs 2 to 60 stops, the campus among them.");
    const key = id || newId();
    await inTx(async (tx) => {
      const { rows: [same] } = await tx.query("SELECT 1 FROM trn_routes WHERE institution_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3", [actor.institutionId, name, key]);
      if (same) fail(409, "A route with this name already exists.");
      const columns = Object.keys(values);
      if (id) {
        const done = await tx.query(`UPDATE trn_routes SET ${columns.map((column, index) => `${column} = $${index + 3}`).join(", ")} WHERE institution_id = $1 AND id = $2`, [actor.institutionId, id, ...Object.values(values)]);
        if (!done.rowCount) fail(404, "Route not found.");
      } else await tx.query(`INSERT INTO trn_routes (institution_id, id, ${columns.join(", ")}) VALUES ($1, $2, ${columns.map((_, index) => `$${index + 3}`).join(", ")})`, [actor.institutionId, key, ...Object.values(values)]);
      // A stop that stays keeps its id, so the passes for it stay right.
      const { rows: before } = await tx.query("SELECT id, name FROM trn_stops WHERE route_id = $1", [key]);
      const kept = new Set(stops.map((item: any) => item.id).filter((value: string) => before.some((row: any) => row.id === value)));
      for (const row of before.filter((item: any) => !kept.has(item.id))) {
        const { rows: [used] } = await tx.query("SELECT 1 FROM trn_passes WHERE stop_id = $1 AND status IN ('ACTIVE', 'ASKED') AND valid_to >= CURRENT_DATE LIMIT 1", [row.id]);
        if (used) fail(409, `${row.name} is the stop of someone with a pass. Move them to another stop first.`);
        await tx.query("DELETE FROM trn_stops WHERE id = $1", [row.id]);
      }
      for (const [index, stop] of stops.entries()) {
        const row = [index, stop.name, stop.to, stop.from, stop.fare, stop.lat, stop.lng];
        if (kept.has(stop.id)) await tx.query("UPDATE trn_stops SET position = $2, name = $3, to_campus_at = $4, from_campus_at = $5, fare = $6, lat = $7, lng = $8 WHERE id = $1", [stop.id, ...row]);
        else await tx.query("INSERT INTO trn_stops (id, route_id, position, name, to_campus_at, from_campus_at, fare, lat, lng) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [newId(), key, ...row]);
      }
      await audit(tx, actor, "transport.route", "trn_route", key, `Saved route ${name} with ${stops.length} stops.`);
    });
    return this.get(actor.institutionId, key);
  },
};
