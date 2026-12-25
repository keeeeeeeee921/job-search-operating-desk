"use server";

import { MAX_BATCH_EMAILS } from "@/lib/batch-input";
import { findDuplicateCandidates } from "@/lib/duplicateDetection";
import { draftFromExtraction } from "@/lib/extractor";
import { cleanJobIdentityFields } from "@/lib/field-noise";
import { normalizeResumeVersion } from "@/lib/resume-version";
import { extractJobFromText } from "@/lib/text-extractor";
import {
  archiveJobRecord,
  deleteJobRecord,
  getPotentialDuplicateCandidates,
  getSearchCycles,
  insertJob,
  matchEmailAgainstActiveRecords,
  updateComments,
  updateJobStage,
  updateResumeVersion
} from "@/lib/server/job-actions-helpers";
import {
  revalidateAfterActiveRecordArchived,
  revalidateAfterActiveRecordDeleted,
  revalidateAfterActiveRecordSaved,
  revalidateAfterCommentsUpdated,
  revalidateAfterResumeVersionUpdated,
  revalidateAfterStageUpdated
} from "@/lib/server/revalidation";
import { assertReadAllowed, getWriteBlock } from "@/lib/server/auth";
import {
  resolveSearchCycleLabel,
  type SearchCycleBoundary
} from "@/lib/search-cycle";
import type {
  DuplicateCandidate,
  EmailMatch,
  JobDraft,
  JobStage,
  JobRecord,
  ResumeVersion
} from "@/lib/types";
import { createId, normalizeLocationForStorage } from "@/lib/utils";

function createRecordFromDraft(
  draft: JobDraft,
  cycles: readonly SearchCycleBoundary[]
): JobRecord {
  const confirmedOrigins = Object.values(draft.fieldOrigins).every(
    (value) => value === "confirmed"
  );
  const timestamp = new Date().toISOString();
  // Last safety net for scraped noise (HTML entities, posting metadata glued
  // onto the location, flattened acronyms) regardless of which extractor or
  // review path produced the draft.
  const identity = cleanJobIdentityFields({
    company: draft.company,
    roleTitle: draft.roleTitle,
    location: draft.location
  });

  return {
    id: createId(),
    roleTitle: identity.roleTitle,
    company: identity.company,
    location: normalizeLocationForStorage(identity.location),
    link: draft.link,
    jobDescription: draft.jobDescription,
    timestamp,
    pool: "active",
    stage: "no_response",
    searchCycleLabel: resolveSearchCycleLabel(timestamp, cycles),
    comments: typeof draft.notes === "string" ? draft.notes.trim() : "",
    applyCountedDateKey: null,
    sourceType: draft.sourceType,
    sourceConfidence: draft.sourceConfidence,
    extractionStatus: confirmedOrigins ? "confirmed" : "needs_review",
    channel: null,
    resumeFile: normalizeResumeVersion(draft.resumeVersion) ?? "",
    postedDate: null
  };
}

export type CreateJobResult =
  | { status: "review"; draft: JobDraft }
  | { status: "duplicate"; draft: JobDraft; candidates: DuplicateCandidate[] }
  | { status: "saved"; record: JobRecord }
  | { status: "blocked"; message: string };

export type WriteActionResult =
  | { ok: true }
  | { ok: false; error: string };

export async function createJobFromText(rawText: string): Promise<CreateJobResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { status: "blocked", message: blocked.message };
  }

  const extraction = extractJobFromText(rawText);
  const draft = draftFromExtraction(extraction);

  if (draft.issues.length > 0) {
    return { status: "review", draft };
  }

  const duplicatePool = await getPotentialDuplicateCandidates({
    company: draft.company,
    roleTitle: draft.roleTitle,
    link: draft.link,
    limit: 120,
    sinceDays: 365
  });
  const candidates = findDuplicateCandidates(draft, duplicatePool);
  if (candidates.length > 0) {
    return { status: "duplicate", draft, candidates };
  }

  const record = createRecordFromDraft(draft, await getSearchCycles());
  await insertJob(record);
  revalidateAfterActiveRecordSaved(record.id);
  return { status: "saved", record };
}

export async function saveReviewedJob(
  draft: JobDraft,
  allowDuplicate = false
): Promise<CreateJobResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { status: "blocked", message: blocked.message };
  }

  const activeJobs = await getPotentialDuplicateCandidates({
    company: draft.company,
    roleTitle: draft.roleTitle,
    link: draft.link,
    limit: 120,
    sinceDays: 365
  });
  const candidates = allowDuplicate
    ? []
    : findDuplicateCandidates(draft, activeJobs);

  if (candidates.length > 0) {
    return { status: "duplicate", draft, candidates };
  }

  const record = createRecordFromDraft(draft, await getSearchCycles());
  await insertJob(record);
  revalidateAfterActiveRecordSaved(record.id);
  return { status: "saved", record };
}

export async function updateJobComments(
  id: string,
  comments: string
): Promise<WriteActionResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { ok: false, error: blocked.message };
  }

  await updateComments(id, comments);
  revalidateAfterCommentsUpdated(id);
  return { ok: true };
}

export async function updateActiveJobStage(
  id: string,
  stage: JobStage
): Promise<WriteActionResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { ok: false, error: blocked.message };
  }

  await updateJobStage(id, stage);
  revalidateAfterStageUpdated(id);
  return { ok: true };
}

export async function updateActiveJobResumeVersion(
  id: string,
  version: ResumeVersion | null
): Promise<WriteActionResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { ok: false, error: blocked.message };
  }

  await updateResumeVersion(id, normalizeResumeVersion(version));
  revalidateAfterResumeVersionUpdated(id);
  return { ok: true };
}

export async function archiveJobToRejected(id: string): Promise<WriteActionResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { ok: false, error: blocked.message };
  }

  await archiveJobRecord(id);
  revalidateAfterActiveRecordArchived();
  return { ok: true };
}

export async function deleteJobPermanently(id: string): Promise<WriteActionResult> {
  const blocked = await getWriteBlock();
  if (blocked) {
    return { ok: false, error: blocked.message };
  }

  await deleteJobRecord(id);
  revalidateAfterActiveRecordDeleted();
  return { ok: true };
}

export async function matchRejectionEmail(
  emailText: string
): Promise<EmailMatch[]> {
  await assertReadAllowed();
  return matchEmailAgainstActiveRecords(emailText);
}

/** Matches each pasted email on its own, in the order given. */
export async function matchRejectionEmails(
  emailTexts: string[]
): Promise<EmailMatch[][]> {
  await assertReadAllowed();
  const results: EmailMatch[][] = [];
  for (const emailText of emailTexts.slice(0, MAX_BATCH_EMAILS)) {
    results.push(await matchEmailAgainstActiveRecords(emailText));
  }
  return results;
}
