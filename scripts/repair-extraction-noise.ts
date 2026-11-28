import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { closeDb } from "../lib/db/client";
import {
  applyStoredIdentityCleanup,
  planStoredIdentityCleanup,
  restoreIdentityFields,
  type IdentityBackup
} from "../lib/server/identity-cleanup";

/**
 * One-time repair of scraped noise in stored company / role title / location
 * values (Workday header text in the location, LinkedIn chrome in the
 * company, undecoded HTML entities, flattened acronyms). New records are
 * already cleaned when they are saved; this is for records saved earlier.
 *
 *   pnpm repair:extraction-noise                      dry run, writes nothing
 *   pnpm repair:extraction-noise -- --apply           writes the fixes and saves
 *                                                     the old values to .data/
 *   pnpm repair:extraction-noise -- --restore <file>  puts the old values back
 *
 * Only company, role title and location change. Values that look wrong but
 * have no safe rule stay as they are and are listed on /data-fixes.
 */

type ScriptMode = "dry-run" | "apply" | "restore";

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) {
    return;
  }

  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed
      .slice(separator + 1)
      .trim()
      .replace(/^['"]|['"]$/g, "");

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function parseArgs(argv: string[]) {
  let mode: ScriptMode = "dry-run";
  let restoreFile = "";

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--apply") {
      mode = "apply";
    } else if (value === "--dry-run") {
      mode = "dry-run";
    } else if (value === "--restore") {
      mode = "restore";
      restoreFile = argv[index + 1] ?? "";
      index += 1;
    }
  }

  return { mode, restoreFile };
}

async function restore(file: string) {
  if (!file || !existsSync(file)) {
    throw new Error(`Backup file not found: ${file || "(none given)"}`);
  }

  const backup = JSON.parse(readFileSync(file, "utf8")) as IdentityBackup;
  const { restored, missing } = await restoreIdentityFields(backup);
  console.log(`Restored ${restored} record(s) from ${file}.`);
  if (missing > 0) {
    console.log(`${missing} record(s) in the backup no longer exist and were skipped.`);
  }
}

async function main() {
  loadEnvFile(path.join(process.cwd(), ".env.local"));
  const { mode, restoreFile } = parseArgs(process.argv.slice(2));

  console.log(`Extraction noise repair (${mode.toUpperCase()})`);
  console.log(`Target: ${process.env.DATABASE_URL ? "Postgres (DATABASE_URL)" : "local store"}`);

  if (mode === "restore") {
    await restore(restoreFile);
    await closeDb().catch(() => undefined);
    return;
  }

  const plan = await planStoredIdentityCleanup();
  const emptiedLocations = plan.fixes.reduce(
    (count, fix) =>
      count + fix.changes.filter((change) => change.field === "location" && !change.after).length,
    0
  );

  console.log(`Scanned records: ${plan.scanned}`);
  console.log(`Records to update: ${plan.fixes.length}`);
  console.log(
    `  company: ${plan.changesByField.company} | roleTitle: ${plan.changesByField.roleTitle} | location: ${plan.changesByField.location} (emptied: ${emptiedLocations})`
  );
  console.log(`Left alone, needs a manual look on /data-fixes: ${plan.manualChecks.length}`);

  console.log("Sample (first 20):");
  for (const fix of plan.fixes.slice(0, 20)) {
    console.log(`  ${fix.record.id} | ${fix.record.pool}`);
    for (const change of fix.changes) {
      console.log(`    ${change.field}: "${change.before}" -> "${change.after || "(empty)"}"`);
    }
  }

  if (mode === "dry-run") {
    console.log("No changes applied. Re-run with --apply to write these fixes.");
    await closeDb().catch(() => undefined);
    return;
  }

  const backupDir = path.join(process.cwd(), ".data", "repair-backups");
  mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(
    backupDir,
    `identity-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  );
  // Written before any record changes, then rewritten with what was applied,
  // so an interrupted run still leaves the old values on disk.
  writeFileSync(
    backupFile,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        entries: plan.fixes.map(({ record }) => ({
          id: record.id,
          company: record.company,
          roleTitle: record.roleTitle,
          location: record.location
        }))
      } satisfies IdentityBackup,
      null,
      2
    )
  );

  const backup = await applyStoredIdentityCleanup(plan);
  writeFileSync(backupFile, JSON.stringify(backup, null, 2));

  console.log(`Applied ${backup.entries.length} record update(s).`);
  console.log(`Old values saved to ${path.relative(process.cwd(), backupFile)}`);
  console.log(
    `To undo: pnpm repair:extraction-noise -- --restore ${path.relative(process.cwd(), backupFile)}`
  );
  await closeDb().catch(() => undefined);
}

void main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb().catch(() => undefined);
  process.exitCode = 1;
});
