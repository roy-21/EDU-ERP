import "../../config/environment";
import path from "node:path";
import { databaseUrl } from "../../database/postgres";
import { restoreInto } from "./backup.service";

// npm run backup:restore -- <backup file> <name of a new database>
const [file, database] = process.argv.slice(2);

const main = async () => {
  if (!file || !database) throw new Error("Give the backup file and the name of a new database:\n  npm run backup:restore -- ../../backups/cerims-20261212-023000.dump erp_db_restored");
  console.log("Reading the backup and filling the new database. This can take several minutes...");
  const found = await restoreInto(path.resolve(file), database);
  const now = new URL(databaseUrl()).pathname.slice(1);
  console.log(`Done. "${database}" has ${found.tables} tables, ${found.institutions} institutions and ${found.users} users.`);
  console.log(`"${now}" was not changed. To use the restored data, stop core-api and voice-api, put "${database}" in place of "${now}"`);
  console.log("in ERP_DATABASE_URL (apps/core-api/.env) and VOICE_DATABASE_URL (apps/voice-api/.env), and start them again.");
};

// Ended by hand: modules that are loaded along keep timers that would hold the command open.
main().then(() => process.exit(0), (err) => {
  console.error(`Not restored: ${err.message}`);
  process.exit(1);
});
