import { postgresService } from "../../database/postgres";
import { date, fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { keyHash, routesService, stopsOf } from "./fleet.service";
import { tellFamily } from "./passes.service";

// Trips: a bus on a route in one direction. Its place comes from the driver's phone while the driver's
// page is open, or from a GPS device with the bus's key. Places are kept for 30 days.

const KEEP_DAYS = 30;
// Two places closer together than this are one.
const EVERY_SECONDS = 8;
// A place older than this is not "now" any more.
const FRESH_MINUTES = 5;
const DIRECTIONS = ["TO_CAMPUS", "FROM_CAMPUS"] as const;

const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(h)));
};

const SELECT = `SELECT t.*, r.name AS route_name, b.reg_no, b.name AS bus_name, b.capacity, d.name AS driver_name, d.phone AS driver_phone, (SELECT COUNT(*)::int FROM trn_boardings g WHERE g.trip_id = t.id) AS boarded
  FROM trn_trips t JOIN trn_routes r ON r.id = t.route_id LEFT JOIN trn_buses b ON b.id = t.bus_id LEFT JOIN trn_drivers d ON d.id = t.driver_id`;
const fromRow = (row: any) => ({
  id: row.id, routeId: row.route_id, routeName: row.route_name, busId: row.bus_id, bus: [row.bus_name, row.reg_no].filter(Boolean).join(", "), capacity: row.capacity || 0, driverName: row.driver_name || "", driverPhone: row.driver_phone || "", direction: row.direction, tripOn: row.trip_on,
  startedAt: toIso(row.started_at), endedAt: toIso(row.ended_at), note: row.note, boarded: row.boarded, minutes: row.ended_at ? Math.round((new Date(row.ended_at).getTime() - new Date(row.started_at).getTime()) / 60000) : null,
});

// Where the bus is, said with the stops of its route: those numbers mean more than a place on a map.
const whereabouts = async (trip: any) => {
  const { rows: [last] } = await postgresService.query("SELECT lat, lng, speed, at FROM trn_positions WHERE trip_id = $1 ORDER BY at DESC LIMIT 1", [trip.id]);
  const stops = (await stopsOf([trip.route_id])).map(({ routeId, fare, ...stop }: any) => stop);
  const ordered = trip.direction === "FROM_CAMPUS" ? [...stops].reverse() : stops;
  if (!last) return { position: null, stops: ordered, near: null, passed: -1 };
  const here = { lat: Number(last.lat), lng: Number(last.lng) };
  const placed = ordered.map((stop: any, index: number) => ({ index, name: stop.name, away: stop.lat === null ? null : metres(here, stop) })).filter((item: any) => item.away !== null);
  const near = placed.sort((a: any, b: any) => a.away - b.away)[0] || null;
  // The furthest stop the bus has been within 200 m of on this trip.
  const { rows: track } = await postgresService.query("SELECT lat, lng FROM trn_positions WHERE trip_id = $1 ORDER BY at", [trip.id]);
  let passed = -1;
  ordered.forEach((stop: any, index: number) => {
    if (stop.lat !== null && track.some((point: any) => metres({ lat: Number(point.lat), lng: Number(point.lng) }, stop) <= 200)) passed = index;
  });
  return {
    position: { ...here, speed: last.speed === null ? null : Math.round(Number(last.speed)), at: toIso(last.at), isFresh: Date.now() - new Date(last.at).getTime() < FRESH_MINUTES * 60000 },
    stops: ordered, near: near ? { name: near.name, away: near.away } : null, passed,
  };
};

const savePosition = async (trip: any, body: any) => {
  const lat = Number(body?.lat), lng = Number(body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) fail(400, "Send lat and lng as numbers.");
  const speed = Number.isFinite(Number(body?.speed)) && body?.speed !== null && Number(body.speed) >= 0 && Number(body.speed) < 250 ? Number(body.speed) : null;
  const { rowCount } = await postgresService.query(
    `INSERT INTO trn_positions (trip_id, lat, lng, speed) SELECT $1::varchar, $2::numeric, $3::numeric, $4::numeric WHERE NOT EXISTS (SELECT 1 FROM trn_positions WHERE trip_id = $1 AND at > NOW() - MAKE_INTERVAL(secs => ${EVERY_SECONDS}))`, [trip.id, lat, lng, speed]);
  return { saved: Boolean(rowCount) };
};

export const tripsService = {
  // The driver or helper behind this account, with the routes they work on.
  async me(actor: Actor) {
    const { rows: [driver] } = await postgresService.query("SELECT * FROM trn_drivers WHERE institution_id = $1 AND user_id = $2 AND is_active", [actor.institutionId, actor.userId]);
    if (!driver) return null;
    const routes = (await routesService.list(actor.institutionId, true)).filter((route: any) => route.driverId === driver.id || route.helperId === driver.id);
    const { rows: [open] } = await postgresService.query(`${SELECT} WHERE t.institution_id = $1 AND t.ended_at IS NULL AND t.route_id = ANY($2) ORDER BY t.started_at DESC LIMIT 1`, [actor.institutionId, routes.map((route: any) => route.id)]);
    return { driverId: driver.id as string, name: driver.name as string, licenceEnded: driver.job === "DRIVER" && Boolean(driver.licence_until) && driver.licence_until < todayBd(), routes, trip: open ? { ...fromRow(open), ...(await whereabouts(open)) } : null };
  },

  // `office` may start and end any trip; a driver only those of their own routes.
  async start(actor: Actor, body: any, office: boolean) {
    const route = await routesService.get(actor.institutionId, String(body?.routeId || ""));
    const me = await this.me(actor);
    if (!office && !me?.routes.some((item: any) => item.id === route.id)) fail(403, "This is not your route.");
    if (!route.isActive) fail(409, "This route is not running.");
    if (!route.busId) fail(409, "This route has no bus. The transport office sets it under Routes.");
    if (route.busStatus !== "ACTIVE") fail(409, "The bus of this route is in the workshop or retired.");
    const direction = oneOf(body?.direction, "Direction", DIRECTIONS);
    const id = newId();
    await inTx(async (tx) => {
      await tx.query("SELECT id FROM trn_buses WHERE id = $1 FOR UPDATE", [route.busId]);
      const { rows: [open] } = await tx.query("SELECT 1 FROM trn_trips WHERE bus_id = $1 AND ended_at IS NULL", [route.busId]);
      if (open) fail(409, "This bus is already on a trip. End that one first.");
      await tx.query("INSERT INTO trn_trips (id, institution_id, route_id, bus_id, driver_id, direction, trip_on, started_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [id, actor.institutionId, route.id, route.busId, me?.driverId || route.driverId, direction, todayBd(), actor.email]);
      await tx.query("DELETE FROM trn_positions p USING trn_trips t WHERE t.id = p.trip_id AND t.institution_id = $1 AND p.at < NOW() - MAKE_INTERVAL(days => $2)", [actor.institutionId, KEEP_DAYS]);
      await audit(tx, actor, "transport.trip.start", "trn_trip", id, `Started ${route.name} ${direction === "TO_CAMPUS" ? "to" : "from"} campus.`);
    });
    // Those with a pass for this route today hear that the bus has left.
    const { rows } = await postgresService.query("SELECT DISTINCT student_id FROM trn_passes WHERE route_id = $1 AND student_id IS NOT NULL AND status = 'ACTIVE' AND $2::date BETWEEN valid_from AND valid_to", [route.id, todayBd()]);
    for (const row of rows) await tellFamily(actor.institutionId, row.student_id, `${route.name} has left`, `${route.bus}, ${direction === "TO_CAMPUS" ? "to" : "from"} campus.`, `bus-trip:${id}`);
    return this.get(actor.institutionId, id);
  },

  async allowed(actor: Actor, id: string, office: boolean) {
    const { rows: [trip] } = await postgresService.query("SELECT * FROM trn_trips WHERE institution_id = $1 AND id = $2", [actor.institutionId, id]);
    if (!trip) return fail(404, "Trip not found.");
    if (!office && !(await this.me(actor))?.routes.some((item: any) => item.id === trip.route_id)) fail(403, "This is not your trip.");
    return trip;
  },
  async get(institutionId: string, id: string) {
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE t.institution_id = $1 AND t.id = $2`, [institutionId, id]);
    if (!row) return fail(404, "Trip not found.");
    const { rows: people } = await postgresService.query(
      "SELECT g.at, COALESCE(s.full_name, t.full_name) AS name, COALESCE(s.student_no, t.employee_no) AS no, st.name AS stop FROM trn_boardings g JOIN trn_passes p ON p.id = g.pass_id JOIN trn_stops st ON st.id = p.stop_id LEFT JOIN acad_students s ON s.id = p.student_id LEFT JOIN acad_teachers t ON t.id = p.teacher_id WHERE g.trip_id = $1 ORDER BY g.at DESC", [id]);
    return { ...fromRow(row), ...(await whereabouts(row)), people: people.map((item: any) => ({ name: item.name, no: item.no, stop: item.stop, at: toIso(item.at) })) };
  },

  async end(actor: Actor, id: string, body: any, office: boolean) {
    const trip = await this.allowed(actor, id, office);
    if (trip.ended_at) fail(409, "This trip has already ended.");
    await postgresService.query("UPDATE trn_trips SET ended_at = NOW(), note = $2 WHERE id = $1 AND ended_at IS NULL", [id, text(body?.note, "Note", 300)]);
    await audit(postgresService, actor, "transport.trip.end", "trn_trip", id, "Ended a trip.");
    return this.get(actor.institutionId, id);
  },

  async position(actor: Actor, id: string, body: any, office: boolean) {
    const trip = await this.allowed(actor, id, office);
    if (trip.ended_at) fail(409, "This trip has ended.");
    return savePosition(trip, body);
  },

  // A GPS device knows only its bus. Outside a trip its place is not kept, only that it works.
  async device(key: string, body: any) {
    const { rows: [bus] } = key ? await postgresService.query("UPDATE trn_buses SET device_seen_at = NOW() WHERE device_hash = $1 RETURNING id", [keyHash(key)]) : { rows: [] };
    if (!bus) return fail(401, "This key is not known.");
    const { rows: [trip] } = await postgresService.query("SELECT * FROM trn_trips WHERE bus_id = $1 AND ended_at IS NULL", [bus.id]);
    return trip ? { ...(await savePosition(trip, body)), onTrip: true } : { saved: false, onTrip: false };
  },

  // The pass at the door: right route, right days, once a trip. The family hears that the student is on board.
  async board(actor: Actor, id: string, body: any, office: boolean) {
    const trip = await this.allowed(actor, id, office);
    if (trip.ended_at) fail(409, "This trip has ended.");
    const code = text(body?.code, "Pass", 40, true).toUpperCase();
    const { rows: [pass] } = await postgresService.query(
      `SELECT p.*, COALESCE(s.full_name, t.full_name) AS name, COALESCE(s.student_no, t.employee_no) AS no, st.name AS stop, r.name AS route FROM trn_passes p JOIN trn_stops st ON st.id = p.stop_id JOIN trn_routes r ON r.id = p.route_id
       LEFT JOIN acad_students s ON s.id = p.student_id LEFT JOIN acad_teachers t ON t.id = p.teacher_id WHERE p.institution_id = $1 AND p.code = $2`, [actor.institutionId, code]);
    const answer = (ok: boolean, message: string) => ({ ok, message, name: pass?.name || "", no: pass?.no || "", stop: pass?.stop || "" });
    if (!pass) return answer(false, "No pass has this code.");
    const today = todayBd();
    if (pass.status !== "ACTIVE") return answer(false, "This pass is not running.");
    if (pass.valid_to < today) return answer(false, `This pass ended on ${pass.valid_to}.`);
    if (pass.valid_from > today) return answer(false, `This pass starts on ${pass.valid_from}.`);
    if (pass.route_id !== trip.route_id) return answer(false, `This pass is for ${pass.route}.`);
    const done = await postgresService.query("INSERT INTO trn_boardings (trip_id, pass_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, pass.id]);
    if (!done.rowCount) return answer(false, "This pass was already used on this trip.");
    if (pass.student_id) await tellFamily(actor.institutionId, pass.student_id, `${pass.name} is on the bus`, `${pass.route}, ${trip.direction === "TO_CAMPUS" ? "to" : "from"} campus.`, `bus-board:${id}:${pass.id}`);
    return answer(true, "Welcome aboard.");
  },

  async live(institutionId: string, routeId = "") {
    const { rows } = await postgresService.query(`${SELECT} WHERE t.institution_id = $1 AND t.ended_at IS NULL AND ($2 = '' OR t.route_id = $2) ORDER BY t.started_at`, [institutionId, routeId]);
    return Promise.all(rows.map(async (row: any) => ({ ...fromRow(row), ...(await whereabouts(row)) })));
  },

  async history(institutionId: string, filters: { from?: string; to?: string; routeId?: string }) {
    const from = date(filters.from, "From") || new Date(Date.now() + 6 * 3_600_000 - 7 * 86_400_000).toISOString().slice(0, 10), to = date(filters.to, "To") || todayBd();
    const { rows } = await postgresService.query(`${SELECT} WHERE t.institution_id = $1 AND t.trip_on BETWEEN $2 AND $3 AND ($4 = '' OR t.route_id = $4) ORDER BY t.started_at DESC LIMIT 500`, [institutionId, from, to, filters.routeId || ""]);
    return rows.map(fromRow);
  },

  async summary(institutionId: string) {
    const today = todayBd();
    const { rows: [row] } = await postgresService.query(
      `SELECT (SELECT COUNT(*)::int FROM trn_buses WHERE institution_id = $1 AND status = 'ACTIVE') AS buses, (SELECT COUNT(*)::int FROM trn_buses WHERE institution_id = $1 AND status = 'WORKSHOP') AS workshop,
         (SELECT COUNT(*)::int FROM trn_routes WHERE institution_id = $1 AND is_active) AS routes, (SELECT COUNT(*)::int FROM trn_passes WHERE institution_id = $1 AND status = 'ACTIVE' AND valid_to >= $2) AS passes,
         (SELECT COUNT(*)::int FROM trn_passes WHERE institution_id = $1 AND status = 'ASKED') AS asked, (SELECT COUNT(*)::int FROM trn_trips WHERE institution_id = $1 AND ended_at IS NULL) AS running,
         (SELECT COUNT(*)::int FROM trn_trips WHERE institution_id = $1 AND trip_on = $2) AS trips, (SELECT COUNT(*)::int FROM trn_boardings g JOIN trn_trips t ON t.id = g.trip_id WHERE t.institution_id = $1 AND t.trip_on = $2) AS boarded`, [institutionId, today]);
    return row;
  },
};
