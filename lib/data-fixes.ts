import { cleanJobIdentityFields } from "@/lib/field-noise";
import type { JobPool } from "@/lib/types";

/**
 * Plans cleanup of scraped noise in stored company / role title / location
 * values. Shared by the /data-fixes page and scripts/repair-extraction-noise.ts.
 * Planning never writes; applying goes through updateJobIdentityFields.
 */

export type IdentityField = "company" | "roleTitle" | "location";

export type IdentityRecord = {
  id: string;
  pool: JobPool;
  company: string;
  roleTitle: string;
  location: string;
  timestamp: string;
};

export type FieldChange = {
  field: IdentityField;
  before: string;
  after: string;
};

export type PlannedFix = {
  record: IdentityRecord;
  changes: FieldChange[];
};

export type ManualCheck = {
  record: IdentityRecord;
  reason: string;
};

const IDENTITY_FIELDS: readonly IdentityField[] = ["company", "roleTitle", "location"];

export function planIdentityFix(record: IdentityRecord): PlannedFix | null {
  const cleaned = cleanJobIdentityFields({
    company: record.company,
    roleTitle: record.roleTitle,
    location: record.location
  });

  const changes: FieldChange[] = [];
  for (const field of IDENTITY_FIELDS) {
    const before = record[field];
    const after = cleaned[field];
    if (before === after) {
      continue;
    }

    // Never blank out a company or title; only a location made of nothing but
    // aggregator chrome can end up empty.
    if (!after && field !== "location") {
      continue;
    }

    changes.push({ field, before, after });
  }

  return changes.length > 0 ? { record, changes } : null;
}

/**
 * Values the automatic cleanup cannot fix but that look wrong: a company that
 * reads like a job title or a tagline, a one-word role title. Listed for a
 * person to look at; never changed automatically.
 */
export function findManualCheck(record: IdentityRecord): ManualCheck | null {
  const cleaned = cleanJobIdentityFields(record);
  const company = cleaned.company.trim();
  const role = cleaned.roleTitle.trim();

  if (!company) {
    return { record, reason: "Company is empty" };
  }

  if (/\b(analyst|engineer|scientist|associate|specialist|developer)\b/i.test(company)) {
    return { record, reason: "Company reads like a job title" };
  }

  if (company.length > 60) {
    return { record, reason: "Company name is unusually long" };
  }

  if (/[一-鿿]/.test(role) === false && role.split(/\s+/).filter(Boolean).length < 2) {
    return { record, reason: "Role title is a single word" };
  }

  return null;
}

export function planDataFixes(records: IdentityRecord[]) {
  const fixes: PlannedFix[] = [];
  const manualChecks: ManualCheck[] = [];

  for (const record of records) {
    const fix = planIdentityFix(record);
    if (fix) {
      fixes.push(fix);
    }

    const check = findManualCheck(record);
    if (check) {
      manualChecks.push(check);
    }
  }

  const changesByField: Record<IdentityField, number> = {
    company: 0,
    roleTitle: 0,
    location: 0
  };
  for (const fix of fixes) {
    for (const change of fix.changes) {
      changesByField[change.field] += 1;
    }
  }

  return { scanned: records.length, fixes, manualChecks, changesByField };
}

/** Applies a planned fix to the record's identity fields. */
export function applyPlannedFix(record: IdentityRecord, fix: PlannedFix) {
  const next = { ...record };
  for (const change of fix.changes) {
    next[change.field] = change.after;
  }
  return next;
}
