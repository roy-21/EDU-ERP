import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { devNull } from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client } from "pg";
import { databaseUrl } from "../../database/postgres";

// PostgreSQL's own programs do the work. They are used from this machine when installed here,
// otherwise from inside the database's Docker container.

const LONGEST_MS = 2 * 3_600_000;

type Tools = { container: string | null; env: NodeJS.ProcessEnv };
type Streams = { input?: Readable; output?: NodeJS.WritableStream };

// Runs one program to its end and gives back what it printed. What it says on the error stream becomes the error.
const run = async (tools: Tools, program: string, args: string[], { input, output }: Streams = {}): Promise<string> => {
  const [command, all] = tools.container ? ["docker", ["exec", "-i", tools.container, program, ...args]] : [program, args];
  const child = spawn(command, all, { env: tools.env, windowsHide: true, timeout: LONGEST_MS, stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  let printed = "";
  let unwritten: unknown = null;
  child.stderr.on("data", (chunk) => (said = (said + chunk).slice(-4000)));
  const ended = new Promise<Error | null>((resolve) => {
    child.on("error", resolve);
    child.on("close", (code, signal) => resolve(code === 0 ? null : new Error(said.trim() || `${program} stopped (${signal || `code ${code}`}).`)));
  });
  // The program may end before it has read everything; its exit code says whether that was a problem.
  child.stdin.on("error", () => undefined);
  const fed = input ? pipeline(input, child.stdin).catch(() => undefined) : child.stdin.end();
  if (!output) child.stdout.on("data", (chunk) => (printed = (printed + chunk).slice(-4000)));
  const kept = output && pipeline(child.stdout, output).catch((err) => {
    unwritten = err;
    child.kill();
  });
  const failed = await ended;
  if (input && failed) input.destroy();
  await Promise.all([fed, kept]);
  // When the file could not be written (a full disk), that is the reason, not the program it stopped.
  if (failed && "code" in failed) throw failed;
  if (unwritten || failed) throw unwritten || failed;
  return printed.trim();
};

const target = () => {
  const url = new URL(databaseUrl());
  return {
    host: url.hostname, port: url.port || "5432", user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)), sslmode: url.searchParams.get("sslmode") || "",
  };
};

export const connectTo = async (database: string) => {
  const url = new URL(databaseUrl());
  url.pathname = `/${encodeURIComponent(database)}`;
  const client = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 15_000 });
  client.on("error", () => undefined);
  await client.connect();
  return client;
};

const IDENTITY = "SELECT system_identifier FROM pg_control_system()";

export const findTools = async (): Promise<Tools> => {
  const db = target();
  if (!process.env.BACKUP_DB_CONTAINER) {
    // The password goes in the environment, because other programs can see a command's arguments.
    const here: Tools = { container: null, env: { ...process.env, PGHOST: db.host, PGPORT: db.port, PGUSER: db.user, PGPASSWORD: db.password, ...(db.sslmode ? { PGSSLMODE: db.sslmode } : {}) } };
    if (await run(here, "pg_dump", ["--version"]).catch(() => "")) return here;
  }
  const container = process.env.BACKUP_DB_CONTAINER || "erp-postgres";
  const tools: Tools = { container, env: process.env };
  // "postgres" is a database every server has, so this works even when our own one is lost.
  const there = await run(tools, "psql", ["-U", db.user, "-d", "postgres", "-Atc", IDENTITY]).catch((err) => {
    throw new Error(`pg_dump is not installed on this server, and it could not be used in the Docker container "${container}" either: ${err.message}`);
  });
  const client = await connectTo("postgres");
  try {
    const { rows } = await client.query(IDENTITY);
    // Otherwise the copy would look fine and hold somebody else's data.
    if (String(rows[0].system_identifier) !== there) throw new Error(`The Docker container "${container}" holds another database server than the one CERIMS uses. Set BACKUP_DB_CONTAINER.`);
  } finally {
    await client.end();
  }
  return tools;
};

const userOf = (tools: Tools) => (tools.container ? ["--username", target().user] : []);

// Everything in the database, compressed, into a new file that only the server's own account can read.
export const dumpTo = (tools: Tools, file: string) =>
  run(tools, "pg_dump", ["--format=custom", "--lock-wait-timeout=60000", ...userOf(tools), "--dbname", target().database], { output: createWriteStream(file, { flags: "wx", mode: 0o600, flush: true }) });

// Reads the whole file as a restore would, without writing anything. A cut or damaged file fails here.
export const readThrough = (tools: Tools, file: string) =>
  run(tools, "pg_restore", ["--file", tools.container ? "/dev/null" : devNull], { input: createReadStream(file) });

export const fillFrom = (tools: Tools, file: string, database: string) =>
  run(tools, "pg_restore", ["--exit-on-error", "--no-owner", "--no-acl", ...userOf(tools), "--dbname", database], { input: createReadStream(file) });

export const sha256Of = async (file: string) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};
