import { applyPlannedFix, planDataFixes, type IdentityRecord } from "@/lib/data-fixes";
import { getIdentityRecords, updateJobIdentityFields } from "@/lib/db/repository";

/**
 * One-time cleanup of scraped noise in records saved before the extractors
 * learned to strip it. New saves are cleaned on the way in (app/actions.ts),
 * so this only matters for old records. Driven by
 * scripts/repair-extraction-noise.ts; the /data-fixes page uses the same plan.
 *
 * Every apply returns the old values so they can be written back with
 * restoreIdentityFields.
 */

export type IdentityBackupEntry = Pick<IdentityRecord, "id" | "company" | "roleTitle" | "location">;

export type IdentityBackup = {
  createdAt: string;
  entries: IdentityBackupEntry[];
};

export async function planStoredIdentityCleanup() {
  return planDataFixes(await getIdentityRecords());
}

/**
 * Writes the planned fixes. Only company, role title and location (and the
 * search text built from them) are touched; stage, dates and comments stay.
 */
export async function applyStoredIdentityCleanup(
  plan: Awaited<ReturnType<typeof planStoredIdentityCleanup>>
): Promise<IdentityBackup> {
  const entries: IdentityBackupEntry[] = [];

  for (const fix of plan.fixes) {
    const { record } = fix;
    entries.push({
      id: record.id,
      company: record.company,
      roleTitle: record.roleTitle,
      location: record.location
    });

    const next = applyPlannedFix(record, fix);
    await updateJobIdentityFields(record.id, {
      company: next.company,
      roleTitle: next.roleTitle,
      location: next.location
    });
  }

  return { createdAt: new Date().toISOString(), entries };
}

/** Puts the values from a backup back exactly as they were. */
export async function restoreIdentityFields(backup: IdentityBackup) {
  const existing = new Set((await getIdentityRecords()).map((record) => record.id));
  let restored = 0;
  let missing = 0;

  for (const entry of backup.entries) {
    if (!existing.has(entry.id)) {
      missing += 1;
      continue;
    }

    await updateJobIdentityFields(entry.id, {
      company: entry.company,
      roleTitle: entry.roleTitle,
      location: entry.location
    });
    restored += 1;
  }

  return { restored, missing };
}
