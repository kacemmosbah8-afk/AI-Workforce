import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Pool } from "pg";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;
// Resolve from this script, not process.cwd(), so Vercel/CI root-directory
// differences cannot silently point discovery at a different folder.
const testDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../src/lib");
const allTestFiles = readdirSync(testDirectory, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".test.mjs"))
  .map((entry) => entry.name)
  .sort();

const requiredMigrationTests = [
  "agent-orchestration-jobs-migration.test.mjs",
  "report-scheduler-migration.test.mjs",
  "workflow-events-migration.test.mjs",
  "workflow-scheduler-migration.test.mjs",
];
const missingMigrationTests = requiredMigrationTests.filter((file) => !allTestFiles.includes(file));
if (missingMigrationTests.length > 0) {
  throw new Error(
    "Test discovery is incomplete. Missing required migration tests: " +
    missingMigrationTests.join(", ") +
    ". Resolved test directory: " + testDirectory,
  );
}

const migrationsOnly = process.argv.includes("--migrations-only");
const testFiles = allTestFiles.filter((file) =>
  migrationsOnly ? file.endsWith("-migration.test.mjs") : true
);
process.stdout.write(
  `Discovered ${allTestFiles.length} test files (${testFiles.length} selected); directory: ${testDirectory}\\n`,
);

let pool;
if (databaseUrl) {
  pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 8000 });
  const client = await pool.connect();
  try {
    // Normalize a pooled backend that may retain a prior SET ROLE state.
    await client.query("SET ROLE aiw_preview");
    const identity = await client.query("select current_database() as database_name,current_user as role_name");
    const row = identity.rows[0];
    if (row.database_name !== "aiw_migration_test" || row.role_name !== "aiw_preview") {
      throw new Error("Refusing destructive migration tests outside the dedicated aiw_migration_test database and aiw_preview role.");
    }
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='postgres') THEN CREATE ROLE postgres NOLOGIN; END IF; END $$;");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='aiw_app') THEN CREATE ROLE aiw_app NOLOGIN; END IF; END $$;");
    await client.query("GRANT aiw_app TO aiw_preview");
  } finally {
    client.release();
  }
}

try {
  for (const file of testFiles) {
    if (pool && file.endsWith("-migration.test.mjs")) {
      const client = await pool.connect();
      try {
        // A pooled backend can be reused after a test's worker connections.
        // Reassert the dedicated owner role before each destructive schema reset.
        await client.query("SET ROLE aiw_preview");
        await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres; GRANT USAGE ON SCHEMA public TO PUBLIC;");
      } finally {
        client.release();
      }
    }
    process.stdout.write("\\n=== " + file + " ===\\n");
    const result = spawnSync(process.execPath, [
      "--experimental-strip-types", "--test", "--test-concurrency=1", resolve(testDirectory, file),
    ], { stdio: "inherit", env: process.env });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
  }
} finally {
  if (pool) await pool.end();
}
