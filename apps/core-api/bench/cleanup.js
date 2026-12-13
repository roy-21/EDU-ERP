// Removes everything a bench run made: node bench/cleanup.js <run>   (or "all" for every bench run)
const path = require("path");
process.chdir(path.join(__dirname, ".."));
require("dotenv").config();
const { postgresService } = require("../dist/database/postgres");
const { removeInstitutions } = require("../test/hostel-helpers");

(async () => {
  const run = process.argv[2];
  if (!run) throw new Error("Give the run id (or all).");
  await postgresService.initialize();
  const prefix = run === "all" ? "bench-%" : `bench-${run}-%`;
  const { rows } = await postgresService.query("SELECT id FROM erp_tenants WHERE id LIKE $1", [prefix]);
  const ids = rows.map((r) => r.id);
  for (let k = 0; k < ids.length; k += 200) await removeInstitutions(ids.slice(k, k + 200));
  console.log(`Removed ${ids.length} bench institution(s).`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
