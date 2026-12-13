// Settings that change how CERIMS looks and reads: name, colours, logo, theme, language, dates.
const test = require("node:test");
const assert = require("node:assert");
const { randomUUID } = require("node:crypto");
const { startModuleTests } = require("./module-helpers");
const { settingsService } = require("../dist/modules/settings/settings.service");

const { tenant, request, live, postgresService } = startModuleTests();
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(10)]);
const file = { fileName: "logo.png", contentBase64: PNG.toString("base64") };

test("everyone in the institution gets its look, and nobody else does", live(async () => {
  const a = tenant(), b = tenant();
  const usual = (await a.call("GET", "/settings/look", undefined, "STUDENT")).data;
  assert.deepStrictEqual([usual.theme, usual.language, usual.dateFormat, usual.timeFormat, usual.allowTheme, usual.allowLanguage, usual.primaryColor, usual.logo],
    ["light", "en", "D MMM YYYY", "24", true, true, null, null]);

  const save = async (section, body) => { const res = await a.call("PUT", `/settings/${section}`, body); assert.strictEqual(res.status, 200, res.error); };
  await save("branding", { brandName: "North", tagline: "Learn well", primaryColor: "#0f766e", secondaryColor: "#134e4a" });
  await save("theme", { defaultTheme: "dark", allowThemeSwitch: false });
  await save("language", { defaultLanguage: "bn" });
  await save("timezone", { dateFormat: "DD/MM/YYYY", timeFormat: "12" });
  await save("general", { supportEmail: "help@example.com", supportPhone: "01700000000" });
  const look = (await a.call("GET", "/settings/look", undefined, "STUDENT")).data;
  assert.deepStrictEqual([look.brandName, look.primaryColor, look.theme, look.allowTheme, look.language, look.allowLanguage, look.dateFormat, look.timeFormat, look.supportEmail],
    ["North", "#0f766e", "dark", false, "bn", true, "DD/MM/YYYY", "12", "help@example.com"]);
  assert.strictEqual((await b.call("GET", "/settings/look")).data.brandName, "");

  // Values that could not be honoured are refused.
  for (const [section, body] of [["branding", { primaryColor: "#ffd700" }], ["branding", { secondaryColor: "#94a3b8" }], ["language", { defaultLanguage: "ar" }], ["theme", { defaultTheme: "pink" }], ["timezone", { timezone: "UTC" }], ["general", { systemName: "x" }]]) {
    assert.strictEqual((await a.call("PUT", `/settings/${section}`, body)).status, 400, JSON.stringify(body));
  }
}));

test("the name on the profile page is the institution's own, everywhere", live(async () => {
  const a = tenant();
  const res = await a.call("PUT", "/settings/institution", { institutionName: "North College", institutionEmail: "Office@example.com", phone: "01711111111", address: "Road 2, Dhaka", shortName: "NC", website: "https://north.example.com" });
  assert.strictEqual(res.status, 200, res.error);
  assert.deepStrictEqual([res.data.data.institutionName, res.data.data.shortName, res.data.data.institutionEmail], ["North College", "NC", "office@example.com"]);
  const { rows: [row] } = await postgresService.query("SELECT name, contact_email, contact_phone, address FROM erp_tenants WHERE id = $1", [a.institution]);
  assert.deepStrictEqual(row, { name: "North College", contact_email: "office@example.com", contact_phone: "01711111111", address: "Road 2, Dhaka" });
  assert.strictEqual((await a.call("GET", "/auth/me")).data.institutionName, "North College");
  assert.strictEqual((await a.call("GET", "/settings/look")).data.institutionName, "North College");
  assert.strictEqual((await a.call("PUT", "/settings/institution", { institutionName: " " })).status, 400);
  // Saving another field leaves the name alone.
  await a.call("PUT", "/settings/institution", { shortName: "N.C." });
  assert.strictEqual((await a.call("GET", "/settings/institution")).data.data.institutionName, "North College");
}));

test("a logo can be seen without signing in, changed and taken away", live(async () => {
  const a = tenant();
  assert.strictEqual((await a.call("PUT", "/settings/logo", { logo: file })).status, 200);
  const { logo } = (await a.call("GET", "/settings/look")).data;
  assert.match(logo, /^\/public\/look\/.+\/logo\?v=\d+$/);
  assert.strictEqual((await request("GET", logo.replace("/logo?", "/favicon?"))).status, 404);
  assert.strictEqual((await request("GET", `/public/look/${randomUUID()}/logo`)).status, 404);
  assert.strictEqual((await request("GET", `/public/look/${a.institution}/maintenanceMode`)).status, 404);
  assert.ok((await settingsService.picture(a.institution, "logo")).content.equals(PNG));
  assert.strictEqual((await a.call("PUT", "/settings/logo", { logo: null })).status, 200);
  assert.strictEqual((await a.call("GET", "/settings/look")).data.logo, null);
}));
