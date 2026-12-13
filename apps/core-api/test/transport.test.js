// Module 18: buses, routes, passes with fees, and trips with live places and boarding.
const test = require("node:test");
const assert = require("node:assert");
const { tenant, ok, request, school, studentLogin, teacherLogin, today, shift, live, postgresService } = require("./module-helpers").startModuleTests();

const STOPS = [{ name: "Mirpur 10", toCampusAt: "07:00", fromCampusAt: "17:40", lat: 23.8069, lng: 90.3687 }, { name: "Farmgate", toCampusAt: "07:30", lat: 23.7583, lng: 90.39, fare: 800 }, { name: "Campus", toCampusAt: "08:00", fromCampusAt: "17:00", lat: 23.728, lng: 90.3985 }];

test("a bus with two seats gives two passes, bills students, and answers requests", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, ["Amin", "Bina", "Chanda"]);
  const bus = ok(await ctx.call("POST", "/transport/buses", { regNo: "dhaka metro-11", name: "Red", capacity: 2, insuranceUntil: shift(today(), 10), fitnessUntil: shift(today(), -1), taxUntil: shift(today(), 300) }), 201);
  assert.deepStrictEqual(bus.papers.map((item) => item.state), ["SOON", "EXPIRED", "OK", "MISSING"]);
  assert.strictEqual((await ctx.call("POST", "/transport/buses", { regNo: "DHAKA METRO-11", capacity: 5 })).status, 409);
  assert.strictEqual((await ctx.call("POST", "/transport/routes", { name: "One", stops: [STOPS[0]] })).status, 400);
  const route = ok(await ctx.call("POST", "/transport/routes", { name: "Mirpur", fare: 1000, busId: bus.id, stops: STOPS }), 201);
  const pass = (person, extra) => ctx.call("POST", "/transport/passes", { holderId: person.id, routeId: route.id, stopId: route.stops[1].id, validFrom: today(), validTo: shift(today(), 45), ...extra });

  const first = ok(await pass(s.students[0]), 201);
  assert.ok(first.invoiceNumber && first.unpaid === first.fee && first.fee % 800 === 0 && first.qr.includes("<svg"));
  assert.strictEqual((await pass(s.students[0])).status, 409, "twice");
  const invoice = ok(await ctx.call("GET", "/finance/invoices")).find((item) => item.invoiceNumber === first.invoiceNumber);
  assert.strictEqual(invoice.amountDue, first.fee);

  const bina = await studentLogin(ctx, s.students[1]);
  const seen = ok(await bina("GET", "/portal/transport"));
  assert.deepStrictEqual([seen.passes, seen.trips, seen.routes[0].isFull], [[], [], false]);
  const asked = ok(await bina("POST", "/portal/transport/passes", { routeId: route.id, stopId: route.stops[0].id, validTo: shift(today(), 20) }), 201);
  assert.deepStrictEqual([asked.status, asked.qr, asked.fee], ["ASKED", "", 1000]);
  assert.strictEqual((await bina("POST", "/portal/transport/passes", { routeId: route.id, stopId: route.stops[0].id, validTo: shift(today(), 20) })).status, 409);
  assert.strictEqual((await bina("POST", `/portal/transport/passes/${first.id}/cancel`)).status, 404, "someone else's pass");
  assert.strictEqual((await ctx.call("POST", `/transport/passes/${asked.id}/decide`, { decision: "REJECT" })).status, 400, "a reason");
  ok(await ctx.call("POST", `/transport/passes/${asked.id}/decide`, { decision: "APPROVE", fee: 0 }));
  assert.strictEqual(ok(await bina("GET", "/portal/transport")).passes[0].status, "ACTIVE");

  const full = await pass(s.students[2]);
  assert.strictEqual(full.status, 409);
  assert.match(full.error, /All 2 seats/);
  // A stop in use cannot vanish; the others can change.
  const without = route.stops.filter((item) => item.name !== "Farmgate");
  assert.strictEqual((await ctx.call("PUT", `/transport/routes/${route.id}`, { ...route, stops: without })).status, 409);
  ok(await ctx.call("POST", `/transport/passes/${first.id}/cancel`, { reason: "Moved house" }));
  assert.strictEqual(ok(await ctx.call("PUT", `/transport/routes/${route.id}`, { ...route, stops: route.stops.map((item) => ({ ...item, name: item.name.toUpperCase() })) })).stops[0].id, route.stops[0].id, "a stop keeps its id");
}));

test("a driver starts a trip, sends places and scans passes; only pass holders see the bus", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, ["Amin", "Bina"]);
  const driverCall = await teacherLogin(ctx, s.teachers[0]);
  const account = ok(await ctx.call("GET", "/transport/drivers/accounts")).find((item) => item.name === "Rafiq Ahmed");
  assert.strictEqual((await ctx.call("POST", "/transport/drivers", { name: "Karim" })).status, 400, "a driver needs a licence");
  const driver = ok(await ctx.call("POST", "/transport/drivers", { name: "Karim", licenceNo: "L-1", licenceUntil: shift(today(), 400), userId: account.id, phone: "01711000000" }), 201);
  const bus = ok(await ctx.call("POST", "/transport/buses", { regNo: "BUS-7", capacity: 40 }), 201);
  const route = ok(await ctx.call("POST", "/transport/routes", { name: "Mirpur", fare: 0, busId: bus.id, driverId: driver.id, stops: STOPS }), 201);
  const other = ok(await ctx.call("POST", "/transport/routes", { name: "Uttara", stops: STOPS.map(({ lat, lng, ...item }) => item) }), 201);
  const give = async (person, r) => ok(await ctx.call("POST", "/transport/passes", { holderId: person.id, routeId: r.id, stopId: r.stops[0].id, validTo: shift(today(), 30) }), 201);
  const [mine, wrong] = [await give(s.students[0], route), await give(s.students[1], other)];
  const [amin, bina] = [await studentLogin(ctx, s.students[0]), await studentLogin(ctx, s.students[1])];

  assert.strictEqual((await driverCall("POST", "/my/trips", { routeId: other.id, direction: "TO_CAMPUS" })).status, 403);
  const trip = ok(await driverCall("POST", "/my/trips", { routeId: route.id, direction: "TO_CAMPUS" }), 201);
  assert.strictEqual((await driverCall("POST", "/my/trips", { routeId: route.id, direction: "TO_CAMPUS" })).status, 409, "one trip a bus");
  assert.strictEqual((await amin("POST", `/my/trips/${trip.id}/position`, { lat: 1, lng: 1 })).status, 403);
  assert.strictEqual((await driverCall("POST", `/my/trips/${trip.id}/position`, { lat: 200, lng: 1 })).status, 400);
  assert.strictEqual(ok(await driverCall("POST", `/my/trips/${trip.id}/position`, { lat: 23.8069, lng: 90.3688, speed: 31 })).saved, true);
  assert.strictEqual(ok(await driverCall("POST", `/my/trips/${trip.id}/position`, { lat: 23.8, lng: 90.37 })).saved, false, "too soon after the last one");
  await postgresService.query("UPDATE trn_positions SET at = NOW() - INTERVAL '10 minutes' WHERE trip_id = $1", [trip.id]);

  // A GPS device with the bus's key does the same.
  const { key } = ok(await ctx.call("POST", `/transport/buses/${bus.id}/device`, { name: "Tracker" }));
  assert.strictEqual((await request("POST", "/public/transport/position", { lat: 23.7584, lng: 90.39 }, undefined, { "X-Device-Key": "wrong" })).status, 401);
  assert.deepStrictEqual(ok(await request("POST", "/public/transport/position", { lat: 23.7584, lng: 90.39 }, undefined, { "X-Device-Key": key })), { saved: true, onTrip: true });
  const [bus1] = ok(await amin("GET", "/portal/transport")).trips;
  assert.deepStrictEqual([bus1.near.name, bus1.passed, bus1.position.isFresh, bus1.driverPhone], ["Farmgate", 1, true, "01711000000"]);
  assert.ok(bus1.near.away < 50);
  assert.deepStrictEqual(ok(await bina("GET", "/portal/transport")).trips, [], "not her bus");

  const board = async (code) => ok(await driverCall("POST", `/my/trips/${trip.id}/board`, { code }));
  assert.deepStrictEqual([(await board(mine.code.toLowerCase())).ok, (await board(mine.code)).ok, (await board(wrong.code)).message, (await board("BP-NOPE")).ok], [true, false, "This pass is for Uttara.", false]);
  const ended = ok(await driverCall("POST", `/my/trips/${trip.id}/end`, { note: "All well" }));
  assert.deepStrictEqual([ended.boarded, ended.people[0].name], [1, "Amin"]);
  assert.strictEqual((await driverCall("POST", `/my/trips/${trip.id}/position`, { lat: 23.8, lng: 90.3 })).status, 409);
  assert.strictEqual(ok(await request("POST", "/public/transport/position", { lat: 23.7, lng: 90.39 }, undefined, { "X-Device-Key": key })).onTrip, false);
  const { rows } = await postgresService.query("SELECT title FROM erp_user_notifications WHERE institution_id = $1 AND kind = 'TRANSPORT' ORDER BY created_at", [ctx.institution]);
  assert.ok(rows.some((row) => row.title === "Amin is on the bus") && rows.some((row) => row.title === "Mirpur has left"));
  assert.strictEqual(ok(await ctx.call("GET", "/transport/trips")).length, 1);
  assert.strictEqual((await tenant().call("GET", `/transport/trips/${trip.id}`)).status, 404);
}));
