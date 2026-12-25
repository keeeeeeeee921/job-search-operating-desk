import { afterAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { closeDb, getDb } from "@/lib/db/client";
import { dailyGoalsTable, jobsTable } from "@/lib/db/schema";
import {
  archiveJobRecord,
  getDailyGoalsState,
  getPotentialDuplicateCandidates,
  insertJob,
  insertJobsWithoutGoalEffects,
  getIdentityRecords,
  getSearchLogAnalytics,
  searchAllRecords,
  searchJobsPage,
  updateJobIdentityFields,
  getActiveJobById,
  updateComments,
  updateJobApplicationDetails,
  updateDailyGoalState,
  updateResumeVersion
} from "@/lib/db/repository";
import type { JobRecord } from "@/lib/types";
import { getEasternDateKey } from "@/lib/utils";

const postgresEnabled = Boolean(process.env.DATABASE_URL);
const smokeId = "postgres-smoke-job";
const triggerSmokeId = "postgres-smoke-trigger-job";
const detailsSmokeId = "postgres-smoke-details-job";
const duplicateSmokeIds = [
  "postgres-smoke-dup-rejected",
  "postgres-smoke-dup-noise-1",
  "postgres-smoke-dup-noise-2",
  "postgres-smoke-walmart-alias"
];

describe.skipIf(!postgresEnabled)("postgres smoke", () => {
  afterAll(async () => {
    if (!postgresEnabled) {
      return;
    }

    await getDb().delete(jobsTable).where(eq(jobsTable.id, smokeId));
    await getDb().delete(jobsTable).where(eq(jobsTable.id, triggerSmokeId));
    await getDb().delete(jobsTable).where(eq(jobsTable.id, detailsSmokeId));
    for (const id of duplicateSmokeIds) {
      await getDb().delete(jobsTable).where(eq(jobsTable.id, id));
    }
    await closeDb();
  });

  it("covers create, comments, archive, and daily goals on real Postgres", async () => {
    const db = getDb();
    const today = getEasternDateKey();
    const initialGoalsRow = (
      await db.select().from(dailyGoalsTable).where(eq(dailyGoalsTable.dateKey, today)).limit(1)
    )[0];

    const record: JobRecord = {
      id: smokeId,
      roleTitle: "Postgres Smoke Analyst",
      company: "Smoke Test Co",
      location: "Remote",
      link: "https://example.com/jobs/postgres-smoke-analyst",
      jobDescription: "Validate the managed Postgres path end to end.",
      timestamp: new Date().toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company",
      sourceConfidence: "high",
      extractionStatus: "confirmed"
    };

    const initialGoals = await getDailyGoalsState();
    await insertJob(record);
    await updateComments(smokeId, "Smoke comment");
    await archiveJobRecord(smokeId);

    const archived = (
      await db.select().from(jobsTable).where(eq(jobsTable.id, smokeId)).limit(1)
    )[0];

    expect(archived.comments).toBe("Smoke comment");
    expect(archived.pool).toBe("rejected");

    await updateDailyGoalState({
      goal: "apply",
      kind: "increment"
    });
    await updateDailyGoalState({
      goal: "follow",
      kind: "target",
      value: 5
    });

    const updatedGoals = await getDailyGoalsState();
    expect(updatedGoals.goals.apply.count).toBe(initialGoals.goals.apply.count + 1);
    expect(updatedGoals.goals.follow.target).toBe(5);

    await getDb().delete(jobsTable).where(eq(jobsTable.id, smokeId));

    await db.execute(sql`
      insert into jobs (
        id,
        role_title,
        company,
        location,
        link,
        job_description,
        search_text,
        "timestamp",
        pool,
        comments,
        apply_counted_date_key,
        source_type,
        source_confidence,
        extraction_status
      ) values (
        ${triggerSmokeId},
        'Trigger Analyst',
        'Trigger Test Co',
        'Remote',
        '',
        'Trigger check for search_text autopopulation.',
        '',
        now(),
        'active',
        '',
        null,
        'unknown',
        'unknown',
        'needs_review'
      )
    `);

    const inserted = (
      await db.select().from(jobsTable).where(eq(jobsTable.id, triggerSmokeId)).limit(1)
    )[0];

    expect(inserted.searchText).toBe("trigger test co trigger analyst remote");

    await db
      .update(jobsTable)
      .set({
        company: "Trigger Updated Co",
        searchText: ""
      })
      .where(eq(jobsTable.id, triggerSmokeId));

    const updated = (
      await db.select().from(jobsTable).where(eq(jobsTable.id, triggerSmokeId)).limit(1)
    )[0];
    expect(updated.searchText).toBe("trigger updated co trigger analyst remote");

    await getDb().delete(jobsTable).where(eq(jobsTable.id, triggerSmokeId));

    if (initialGoalsRow) {
      await db
        .update(dailyGoalsTable)
        .set({
          applyCount: initialGoalsRow.applyCount,
          applyAdjustment: initialGoalsRow.applyAdjustment,
          applyTarget: initialGoalsRow.applyTarget,
          connectCount: initialGoalsRow.connectCount,
          connectTarget: initialGoalsRow.connectTarget,
          followCount: initialGoalsRow.followCount,
          followTarget: initialGoalsRow.followTarget
        })
        .where(eq(dailyGoalsTable.dateKey, today));
    } else {
      await db.delete(dailyGoalsTable).where(eq(dailyGoalsTable.dateKey, today));
    }
  });
  it("checks duplicates against Rejected and searches every list on real Postgres", async () => {
    const base = {
      location: "Austin, Texas, United States",
      link: "",
      jobDescription: "Pricing analysis for grocery categories.",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company" as const,
      sourceConfidence: "high" as const,
      extractionStatus: "confirmed" as const
    };
    const rejected: JobRecord = {
      ...base,
      id: duplicateSmokeIds[0]!,
      roleTitle: "Smoke Pricing Analyst",
      company: "Smoke Duplicate Foods",
      timestamp: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      pool: "rejected",
      stage: "rejected"
    };
    const noise: JobRecord[] = duplicateSmokeIds.slice(1, 3).map((id, index) => ({
      ...base,
      id,
      roleTitle: "Smoke Pricing Analyst",
      company: `Smoke Noise ${index}`,
      timestamp: new Date(Date.now() - index * 1_000).toISOString(),
      pool: "active",
      stage: "no_response"
    }));
    await insertJobsWithoutGoalEffects([...noise, rejected]);

    const candidates = await getPotentialDuplicateCandidates({
      company: "Smoke Duplicate Foods",
      roleTitle: "Smoke Pricing Analyst",
      limit: 2
    });
    expect(candidates[0]?.id).toBe(rejected.id);
    expect(candidates).toHaveLength(2);

    const activeOnly = await getPotentialDuplicateCandidates({
      company: "Smoke Duplicate Foods",
      roleTitle: "Smoke Pricing Analyst",
      pools: ["active"]
    });
    expect(activeOnly.some((record) => record.id === rejected.id)).toBe(false);

    const result = await searchAllRecords({ query: "Smoke Duplicate Foods" });
    expect(result.counts.rejected).toBe(1);
    expect(result.records[0]).toMatchObject({ id: rejected.id, pool: "rejected" });
  });
  it("matches company aliases and writes identity fixes on real Postgres", async () => {
    const record: JobRecord = {
      id: duplicateSmokeIds[3]!,
      roleTitle: "Smoke Alias Analyst",
      company: "Wal-Mart Transportation",
      location: "remote type Hybrid locations Bentonville, AR time type Full time",
      link: "",
      jobDescription: "Alias smoke.",
      timestamp: new Date().toISOString(),
      pool: "rejected",
      stage: "rejected",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company",
      sourceConfidence: "high",
      extractionStatus: "confirmed"
    };
    await insertJobsWithoutGoalEffects([record]);

    const found = await searchJobsPage({ pool: "rejected", query: "walmart smoke alias" });
    expect(found.totalCount).toBe(0);
    const byCompany = await searchJobsPage({ pool: "rejected", query: "Walmart" });
    expect(byCompany.records.some((item) => item.id === record.id)).toBe(true);

    const duplicates = await getPotentialDuplicateCandidates({
      company: "Walmart Inc.",
      roleTitle: "Smoke Alias Analyst"
    });
    expect(duplicates[0]?.id).toBe(record.id);

    await updateJobIdentityFields(record.id, {
      company: record.company,
      roleTitle: record.roleTitle,
      location: "Bentonville, AR"
    });
    const stored = (await getIdentityRecords()).find((item) => item.id === record.id);
    expect(stored?.location).toBe("Bentonville, AR");
    const bySearch = await searchJobsPage({ pool: "rejected", query: "bentonville, ar" });
    expect(bySearch.records.some((item) => item.id === record.id)).toBe(true);
  });
  it("stores application details on real Postgres", async () => {
    const record: JobRecord = {
      id: detailsSmokeId,
      roleTitle: "Smoke Details Analyst",
      company: "Smoke Details Co",
      location: "Remote",
      link: "https://jobright.ai/jobs/info/smoke",
      jobDescription: "Details smoke.",
      timestamp: new Date().toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company",
      sourceConfidence: "high",
      extractionStatus: "confirmed",
      channel: "jobright"
    };
    await insertJob(record);
    expect(await getActiveJobById(record.id)).toMatchObject({
      channel: "jobright",
      resumeFile: "",
      postedDate: null
    });

    await updateJobApplicationDetails(record.id, {
      channel: "company_site",
      resumeFile: "Ke_Shi_Resume_Smoke.pdf",
      postedDate: "2026-11-20"
    });
    expect(await getActiveJobById(record.id)).toMatchObject({
      channel: "company_site",
      resumeFile: "Ke_Shi_Resume_Smoke.pdf",
      postedDate: "2026-11-20"
    });

    // The resume version shares the resume_file column and survives rejection.
    await updateResumeVersion(record.id, "DE/BI");
    await archiveJobRecord(record.id);
    const rejected = await searchJobsPage({ pool: "rejected", query: "Smoke Details" });
    expect(rejected.records[0]).toMatchObject({ id: record.id, resumeVersion: "DE/BI" });
    expect((await getSearchLogAnalytics()).resumeVersions.versions).toContainEqual(
      expect.objectContaining({ version: "DE/BI" })
    );
  });
});
