import { countSearchLogFlow } from "@/lib/search-log-flow";
import type {
  JobPool,
  JobStage,
  ResumeVersion,
  ResumeVersionStats
} from "@/lib/types";

/** Which base resume an application was sent with, in display order. */
export const resumeVersions: ResumeVersion[] = ["DA", "DE/BI", "Market", "DS", "Other"];

const resumeVersionSet = new Set<string>(resumeVersions);

/**
 * The version is stored in `jobs.resume_file`, a column that once held resume
 * file names. Anything that is not one of the versions reads as "not set".
 */
export function normalizeResumeVersion(value: unknown): ResumeVersion | null {
  return typeof value === "string" && resumeVersionSet.has(value)
    ? (value as ResumeVersion)
    : null;
}

/**
 * Per version: how many applications, how many got to Screening / OA or
 * further, and how many ended in Rejected. Versions nobody used are left out;
 * records without a version are only counted in `unrecorded`.
 */
export function buildResumeVersionStats(
  rows: ReadonlyArray<{ pool: JobPool; stage: JobStage; resumeFile?: string | null }>
): ResumeVersionStats {
  const recorded = resumeVersions.map((version) => {
    const matching = rows.filter(
      (row) => normalizeResumeVersion(row.resumeFile) === version
    );
    const flow = countSearchLogFlow(matching.map((row) => ({ ...row, count: 1 })));
    return {
      version,
      applied: flow.applied,
      screening: flow.screening,
      rejected: matching.filter((row) => row.pool === "rejected").length
    };
  });
  const counted = recorded.reduce((sum, entry) => sum + entry.applied, 0);

  return {
    versions: recorded.filter((entry) => entry.applied > 0),
    unrecorded: rows.length - counted
  };
}
