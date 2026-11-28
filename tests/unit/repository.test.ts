import { beforeEach, describe, expect, it } from "vitest";
import {
  archiveJobRecord,
  deleteJobRecord,
  getActiveJobById,
  getActiveJobCount,
  getDailyGoalsState,
  getEmailMatchCandidateRecords,
  getJobsPage,
  getJobsByPool,
  getSearchLogAnalytics,
  matchEmailAgainstActiveRecords,
  getPotentialDuplicateCandidates,
  getRecentActiveJobs,
  hasActiveJobs,
  insertJobsWithoutGoalEffects,
  insertJob,
  repairTodayConnectGoalBaseline,
  resetCurrentEnvironmentToSeedState,
  resetDatabaseForTests,
  searchActiveJobsPage,
  searchAllRecords,
  searchJobsPage,
  updateComments,
  updateDailyGoalState,
  updateJobStage
} from "@/lib/db/repository";
import { DAILY_GOALS_DEFAULTS } from "@/lib/daily-goals-defaults";
import type { JobRecord } from "@/lib/types";

delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
delete process.env.VERCEL;
process.env.JOB_DESK_DB_DIR = ".data/job-desk-vitest";

describe("repository", () => {
  beforeEach(async () => {
    await resetDatabaseForTests();
  });

  it("loads seeded active and rejected records from the database", async () => {
    const active = await getJobsByPool("active");
    const rejected = await getJobsByPool("rejected");

    expect(active.length).toBeGreaterThan(0);
    expect(rejected.length).toBeGreaterThan(0);
  });

  it("returns recent active jobs as lightweight preview rows", async () => {
    const active = await getJobsByPool("active");
    const recent = await getRecentActiveJobs(2);

    expect(recent).toHaveLength(2);
    expect(recent[0]?.timestamp >= recent[1]?.timestamp).toBe(true);
    expect(recent[0]?.jobDescriptionPreview.length).toBeLessThanOrEqual(
      active[0]?.jobDescription.length ?? 10_000
    );
    expect("jobDescription" in recent[0]).toBe(false);
  });

  it("returns paginated pool rows without full job descriptions", async () => {
    const page = await getJobsPage({
      pool: "active",
      page: 1,
      pageSize: 2
    });

    expect(page.records).toHaveLength(2);
    expect(page.totalCount).toBeGreaterThanOrEqual(2);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(2);
    expect(page.totalPages).toBeGreaterThanOrEqual(1);
    expect("jobDescription" in page.records[0]).toBe(false);
  });

  it("searches Active records in the repository layer and paginates results", async () => {
    const page = await searchActiveJobsPage({
      query: "IBM Canada Associate Business Analyst",
      page: 1,
      pageSize: 5
    });

    expect(page.records.length).toBeGreaterThan(0);
    expect(page.records.every((record) => record.company.includes("IBM Canada"))).toBe(
      true
    );
    expect(page.records.every((record) => "jobDescription" in record === false)).toBe(true);
  });

  it("searches Rejected records without loading full descriptions", async () => {
    const rejected = await getJobsByPool("rejected");
    const target = rejected[0];
    expect(target).toBeDefined();

    const page = await searchJobsPage({
      pool: "rejected",
      query: `${target?.company} ${target?.roleTitle}`,
      page: 1,
      pageSize: 5
    });

    expect(page.records.some((record) => record.id === target?.id)).toBe(true);
    expect(page.records.every((record) => "jobDescription" in record === false)).toBe(true);
  });

  it("scopes Active lists, search, recent items, and counts to the current search cycle", async () => {
    const seededActive = await getJobsByPool("active");
    const seededCurrent = seededActive.filter(
      (record) => record.searchCycleLabel === "Search 02"
    );
    const seededOlder = seededActive.filter(
      (record) => record.searchCycleLabel === "Search 01"
    );
    expect(seededCurrent.length).toBeGreaterThan(0);
    expect(seededOlder.length).toBeGreaterThan(0);
    expect(seededCurrent.length + seededOlder.length).toBe(seededActive.length);

    await insertJob({
      id: "cycle-current-1",
      roleTitle: "Revenue Analyst",
      company: "Northwind Analytics",
      location: "Remote",
      link: "https://example.com/jobs/northwind-revenue-analyst",
      jobDescription: "Own weekly revenue reporting for the sales organization.",
      timestamp: new Date().toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company",
      sourceConfidence: "high",
      extractionStatus: "confirmed"
    });

    const currentPage = await getJobsPage({ pool: "active", searchCycle: "current" });
    expect(currentPage.totalCount).toBe(seededCurrent.length + 1);
    expect(currentPage.records[0]?.id).toBe("cycle-current-1");
    expect(currentPage.records.every((record) => record.id !== "seed-active-1")).toBe(true);

    const olderPage = await getJobsPage({ pool: "active", searchCycle: "older" });
    expect(olderPage.totalCount).toBe(seededOlder.length);
    expect(olderPage.records.some((record) => record.id === "cycle-current-1")).toBe(false);

    const allPage = await getJobsPage({ pool: "active" });
    expect(allPage.totalCount).toBe(seededActive.length + 1);

    expect(await getActiveJobCount("current")).toBe(seededCurrent.length + 1);
    expect(await getActiveJobCount("older")).toBe(seededOlder.length);
    expect(await getActiveJobCount()).toBe(seededActive.length + 1);

    const recent = await getRecentActiveJobs(4, "current");
    expect(recent[0]?.id).toBe("cycle-current-1");
    expect(recent.every((record) => record.id !== "seed-active-1")).toBe(true);

    const currentSearch = await searchActiveJobsPage({
      query: "IBM Canada",
      searchCycle: "current"
    });
    expect(currentSearch.totalCount).toBe(0);

    const olderSearch = await searchActiveJobsPage({
      query: "IBM Canada",
      searchCycle: "older"
    });
    expect(olderSearch.totalCount).toBeGreaterThan(0);
    expect(olderSearch.records.every((record) => record.company.includes("IBM Canada"))).toBe(
      true
    );
  });

  it("returns active counts without loading full records into the page layer", async () => {
    const active = await getJobsByPool("active");
    const count = await getActiveJobCount();

    expect(count).toBe(active.length);
    expect(await hasActiveJobs()).toBe(true);
  });

  it("prefilters duplicate candidates before full similarity scoring", async () => {
    const candidates = await getPotentialDuplicateCandidates({
      company: "IBM Canada",
      roleTitle: "Associate Business Analyst - Entry Level",
      limit: 2,
      sinceDays: 365
    });

    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThanOrEqual(2);
  });

  function makeRecord(overrides: Partial<JobRecord> & Pick<JobRecord, "id">): JobRecord {
    return {
      roleTitle: "Data Analyst",
      company: "Acme Retail",
      location: "Austin, Texas, United States",
      link: "",
      jobDescription: "Analyze store sales and build dashboards.",
      timestamp: new Date(Date.now() - 60_000).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company",
      sourceConfidence: "high",
      extractionStatus: "confirmed",
      ...overrides
    };
  }

  it("includes rejected records in duplicate candidates by default", async () => {
    const rejected = makeRecord({
      id: "dup-rejected-acme",
      company: "Acme Duplicate Check Co",
      roleTitle: "Business Data Analyst I",
      pool: "rejected",
      stage: "rejected"
    });
    await insertJobsWithoutGoalEffects([rejected]);

    const candidates = await getPotentialDuplicateCandidates({
      company: "Acme Duplicate Check Co",
      roleTitle: "Business Data Analyst I"
    });
    expect(candidates.some((record) => record.id === rejected.id)).toBe(true);

    const activeOnly = await getPotentialDuplicateCandidates({
      company: "Acme Duplicate Check Co",
      roleTitle: "Business Data Analyst I",
      pools: ["active"]
    });
    expect(activeOnly.some((record) => record.id === rejected.id)).toBe(false);
  });

  it("keeps same-company matches ahead of newer role-token matches", async () => {
    const target = makeRecord({
      id: "dup-strong-target",
      company: "Quillmark Foods",
      roleTitle: "Pricing Analyst",
      timestamp: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      pool: "rejected",
      stage: "rejected"
    });
    const noise = Array.from({ length: 8 }, (_, index) =>
      makeRecord({
        id: `dup-token-noise-${index}`,
        company: `Noise Company ${index}`,
        roleTitle: "Pricing Analyst",
        timestamp: new Date(Date.now() - index * 1_000).toISOString()
      })
    );
    await insertJobsWithoutGoalEffects([...noise, target]);

    const candidates = await getPotentialDuplicateCandidates({
      company: "Quillmark Foods",
      roleTitle: "Pricing Analyst",
      limit: 3
    });
    expect(candidates[0]?.id).toBe(target.id);
    expect(candidates).toHaveLength(3);
  });

  it("searches every record at once and reports counts per list", async () => {
    await insertJobsWithoutGoalEffects([
      makeRecord({ id: "all-search-active", company: "Zephyr Outdoor" }),
      makeRecord({
        id: "all-search-rejected-1",
        company: "Zephyr Outdoor",
        pool: "rejected",
        stage: "rejected"
      }),
      makeRecord({
        id: "all-search-rejected-2",
        company: "Zephyr Outdoor",
        roleTitle: "BI Analyst",
        pool: "rejected",
        stage: "round_1"
      })
    ]);

    const result = await searchAllRecords({ query: "zephyr outdoor", limit: 10 });
    expect(result.counts.rejected).toBe(2);
    expect(result.counts.active_current + result.counts.active_older).toBe(1);
    expect(result.records).toHaveLength(3);
    expect(result.records.find((record) => record.id === "all-search-rejected-2")).toMatchObject({
      pool: "rejected",
      stage: "round_1"
    });

    const empty = await searchAllRecords({ query: "   " });
    expect(empty.records).toHaveLength(0);
  });

  it("prefilters email matching candidates from active records only", async () => {
    const candidates = await getEmailMatchCandidateRecords({
      emailText:
        "Thank you for applying to IBM Canada for the Associate Business Analyst - Entry Level position. We will not move forward.",
      limit: 5,
      sinceDays: 365
    });

    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThanOrEqual(5);
    expect(candidates.every((record) => record.pool === "active")).toBe(true);
  });

  it("supports title + company query matching in Update by Email hybrid mode", async () => {
    const now = Date.now();
    const target: JobRecord = {
      id: "email-query-capital-one",
      roleTitle: "Senior Associate, Data Scientist - Applied AI",
      company: "Capital One",
      location: "McLean, Virginia, United States",
      link: "https://www.capitalonecareers.com/job/123",
      jobDescription:
        "Applied AI role supporting commercial credit modeling and experimentation.",
      timestamp: new Date(now - 60_000).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "company",
      sourceConfidence: "high",
      extractionStatus: "confirmed"
    };

    await insertJobsWithoutGoalEffects([target]);

    const matches = await matchEmailAgainstActiveRecords(
      "Senior Associate, Data Scientist - Applied AI Capital One"
    );

    expect(matches.length).toBeGreaterThan(0);
    expect(matches.length).toBeLessThanOrEqual(10);
    expect(matches.some((item) => item.record.id === target.id)).toBe(true);
    const targetMatch = matches.find((item) => item.record.id === target.id);
    expect(matches[0]?.record.id).toBe(target.id);
    expect(targetMatch?.reasons).toContain("Company matches");
  });

  it("returns hybrid Update by Email matches ordered by newest timestamp", async () => {
    const now = Date.now();
    const newer: JobRecord = {
      id: "email-query-order-newer",
      roleTitle: "Data Analyst",
      company: "Capital One",
      location: "New York, New York, United States",
      link: "",
      jobDescription: "Data Analyst role supporting card risk analytics.",
      timestamp: new Date(now).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "confirmed"
    };
    const older: JobRecord = {
      ...newer,
      id: "email-query-order-older",
      timestamp: new Date(now - 86_400_000).toISOString()
    };

    await insertJobsWithoutGoalEffects([older, newer]);

    const matches = await matchEmailAgainstActiveRecords(
      "Data Analyst Capital One"
    );

    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(new Date(matches[0]?.record.timestamp ?? 0).getTime()).toBeGreaterThanOrEqual(
      new Date(matches[1]?.record.timestamp ?? 0).getTime()
    );
  });

  it("keeps an older exact title+company query match visible with many recent noisy records", async () => {
    const now = Date.now();
    const noisyRecords: JobRecord[] = Array.from({ length: 120 }, (_, index) => ({
      id: `email-query-noise-${index}`,
      roleTitle: "Senior Associate, Data Scientist",
      company: `Noise Company ${index}`,
      location: "United States",
      link: "",
      jobDescription: "Data science role with analytics and modeling scope.",
      timestamp: new Date(now - index * 60_000).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "confirmed"
    }));
    const target: JobRecord = {
      id: "email-query-older-capital-one",
      roleTitle: "Senior Associate, Data Scientist - Applied AI",
      company: "Capital One",
      location: "McLean, Virginia, United States",
      link: "",
      jobDescription: "Applied AI role for commercial credit risk modeling.",
      timestamp: new Date(now - 45 * 24 * 60 * 60 * 1000).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "confirmed"
    };

    await insertJobsWithoutGoalEffects([...noisyRecords, target]);

    const matches = await matchEmailAgainstActiveRecords(
      "Senior Associate, Data Scientist - Applied AI Capital One"
    );

    expect(matches.some((item) => item.record.id === target.id)).toBe(true);
    expect(matches.length).toBeLessThanOrEqual(10);
  });

  it("keeps older exact company/role email targets in candidates despite recent noisy matches", async () => {
    const now = Date.now();
    const noisyRecords: JobRecord[] = Array.from({ length: 190 }, (_, index) => ({
      id: `email-noise-${index}`,
      roleTitle: "Data Analyst",
      company: `Noise Company ${index}`,
      location: "United States",
      link: "",
      jobDescription:
        "Thank you for your interest in this Data Analyst position. We reviewed your application and will pursue other applicants.",
      timestamp: new Date(now - index * 60_000).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "confirmed"
    }));

    const target: JobRecord = {
      id: "email-target-ttx",
      roleTitle: "Data Analyst III",
      company: "TTX Company",
      location: "Charlotte, NC",
      link: "",
      jobDescription:
        "Billing transformation analyst role for enterprise data and reporting.",
      timestamp: new Date(now - 300 * 24 * 60 * 60 * 1000).toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "confirmed"
    };

    await insertJobsWithoutGoalEffects([...noisyRecords, target]);

    const candidates = await getEmailMatchCandidateRecords({
      emailText:
        "Thank you for your interest in the Data Analyst III position at TTX Company. We decided to pursue other applicants.",
      limit: 180,
      sinceDays: 365
    });

    expect(candidates.some((record) => record.id === target.id)).toBe(true);
  });

  it("updates comments and archives records", async () => {
    const active = await getJobsByPool("active");
    const target = active[0];

    await updateComments(target.id, "Second round interview");
    const updated = await getActiveJobById(target.id);
    expect(updated?.comments).toBe("Second round interview");

    await archiveJobRecord(target.id);
    const afterArchive = await getActiveJobById(target.id);
    const rejected = await getJobsByPool("rejected");

    expect(afterArchive).toBeNull();
    expect(rejected.find((item) => item.id === target.id)?.stage).toBe(
      "rejected"
    );
  });

  it("updates active stages and preserves advanced stage when archived", async () => {
    const active = await getJobsByPool("active");
    const target = active[0];

    await updateJobStage(target.id, "round_2");
    const updated = await getActiveJobById(target.id);
    expect(updated?.stage).toBe("round_2");

    await archiveJobRecord(target.id);
    const rejected = await getJobsByPool("rejected");
    expect(rejected.find((item) => item.id === target.id)?.stage).toBe(
      "round_2"
    );
  });

  it("assigns search cycle labels from timestamps during bulk inserts", async () => {
    await insertJobsWithoutGoalEffects([
      {
        id: "sankey-active-applied",
        roleTitle: "Analytics Intern",
        company: "Flow Co",
        location: "Remote",
        link: "",
        jobDescription: "Entry-level analytics role.",
        timestamp: "2026-04-03T03:59:59.000Z",
        pool: "active",
        stage: "no_response",
        searchCycleLabel: null,
        comments: "",
        applyCountedDateKey: null,
        sourceType: "company",
        sourceConfidence: "high",
        extractionStatus: "confirmed"
      },
      {
        id: "sankey-rejected-oa",
        roleTitle: "Data Analyst",
        company: "Flow Co",
        location: "Remote",
        link: "",
        jobDescription: "Assessment-heavy analyst role.",
        timestamp: "2026-04-03T04:00:00.000Z",
        pool: "rejected",
        stage: "screening_oa",
        searchCycleLabel: null,
        comments: "Completed OA",
        applyCountedDateKey: null,
        sourceType: "linkedin",
        sourceConfidence: "high",
        extractionStatus: "confirmed"
      }
    ]);
    const active = await getJobsByPool("active");
    const rejected = await getJobsByPool("rejected");

    expect(
      active.find((record) => record.id === "sankey-active-applied")?.searchCycleLabel
    ).toBe("Search 01");
    expect(
      rejected.find((record) => record.id === "sankey-rejected-oa")?.searchCycleLabel
    ).toBe("Search 02");

    const analytics = await getSearchLogAnalytics();
    const searchOne = analytics.cycles.find((cycle) => cycle.label === "Search 01");
    const searchTwo = analytics.cycles.find((cycle) => cycle.label === "Search 02");

    expect(
      searchOne?.buckets.some(
        (bucket) => bucket.pool === "active" && bucket.stage === "no_response"
      )
    ).toBe(true);
    expect(
      searchTwo?.buckets.some(
        (bucket) => bucket.pool === "rejected" && bucket.stage === "screening_oa"
      )
    ).toBe(true);
  });

  it("deletes records permanently", async () => {
    const active = await getJobsByPool("active");
    const target = active[0];

    await deleteJobRecord(target.id);

    const afterDelete = await getActiveJobById(target.id);
    const nextActive = await getJobsByPool("active");
    const rejected = await getJobsByPool("rejected");

    expect(afterDelete).toBeNull();
    expect(nextActive.some((item) => item.id === target.id)).toBe(false);
    expect(rejected.some((item) => item.id === target.id)).toBe(false);
  });

  it("increments and updates daily goals in the database", async () => {
    const initial = await getDailyGoalsState();
    const incremented = await updateDailyGoalState({
      goal: "apply",
      kind: "increment"
    });
    const targeted = await updateDailyGoalState({
      goal: "follow",
      kind: "target",
      value: 5
    });

    expect(incremented.goals.apply.count).toBe(initial.goals.apply.count + 1);
    expect(targeted.goals.follow.target).toBe(5);
  });

  it("starts connect with the default daily baseline", async () => {
    const initial = await getDailyGoalsState();

    expect(initial.goals.connect.count).toBe(0);
    expect(initial.goals.connect.target).toBe(DAILY_GOALS_DEFAULTS.connect.target);
  });

  it("can repair today's connect goal back to the default baseline", async () => {
    await updateDailyGoalState({
      goal: "connect",
      kind: "increment"
    });
    await updateDailyGoalState({
      goal: "connect",
      kind: "target",
      value: 12
    });

    const repaired = await repairTodayConnectGoalBaseline({
      count: 0,
      target: DAILY_GOALS_DEFAULTS.connect.target
    });

    expect(repaired.goals.connect.count).toBe(0);
    expect(repaired.goals.connect.target).toBe(DAILY_GOALS_DEFAULTS.connect.target);
  });

  it("increments apply automatically when a new Active record is inserted", async () => {
    const initial = await getDailyGoalsState();
    const record: JobRecord = {
      id: "daily-goal-auto-apply",
      roleTitle: "Auto Apply Analyst",
      company: "Goal Test Co",
      location: "Remote",
      link: "",
      jobDescription: "Verify apply goals increment when Active records are added.",
      timestamp: new Date().toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "needs_review"
    };

    await insertJob(record);
    const inserted = await getActiveJobById(record.id);
    const next = await getDailyGoalsState();

    expect(next.goals.apply.count).toBe(initial.goals.apply.count + 1);
    expect(inserted?.searchCycleLabel).toBeTruthy();
  });

  it("rolls back Apply when a same-day auto-counted record is deleted", async () => {
    const initial = await getDailyGoalsState();
    const record: JobRecord = {
      id: "daily-goal-delete-rollback",
      roleTitle: "Delete Rollback Analyst",
      company: "Goal Test Co",
      location: "Remote",
      link: "",
      jobDescription: "Verify apply goals decrement when same-day records are deleted.",
      timestamp: new Date().toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "needs_review"
    };

    await insertJob(record);
    await deleteJobRecord(record.id);

    const next = await getDailyGoalsState();
    expect(next.goals.apply.count).toBe(initial.goals.apply.count);
  });

  it("rolls back Apply when a same-day auto-counted record is archived", async () => {
    const initial = await getDailyGoalsState();
    const record: JobRecord = {
      id: "daily-goal-archive-rollback",
      roleTitle: "Archive Rollback Analyst",
      company: "Goal Test Co",
      location: "Remote",
      link: "",
      jobDescription: "Verify apply goals decrement when same-day records are archived.",
      timestamp: new Date().toISOString(),
      pool: "active",
      stage: "no_response",
      searchCycleLabel: null,
      comments: "",
      applyCountedDateKey: null,
      sourceType: "unknown",
      sourceConfidence: "unknown",
      extractionStatus: "needs_review"
    };

    await insertJob(record);
    await archiveJobRecord(record.id);

    const next = await getDailyGoalsState();
    expect(next.goals.apply.count).toBe(initial.goals.apply.count);
  });

  it("does not roll back Apply for historical imports that never auto-counted", async () => {
    const initial = await getDailyGoalsState();

    await insertJobsWithoutGoalEffects([
      {
        id: "historical-no-rollback",
        roleTitle: "Historical Analyst",
        company: "Archive Co",
        location: "Remote",
        link: "",
        jobDescription: "Imported from curated workbook data.",
        timestamp: "2025-10-01T12:00:00.000Z",
        pool: "active",
        stage: "no_response",
        searchCycleLabel: null,
        comments: "Historical import",
        applyCountedDateKey: null,
        sourceType: "unknown",
        sourceConfidence: "high",
        extractionStatus: "confirmed"
      }
    ]);

    await deleteJobRecord("historical-no-rollback");

    const next = await getDailyGoalsState();
    expect(next).toEqual(initial);
  });

  it("preserves daily goals during bulk historical imports", async () => {
    const initialGoals = await getDailyGoalsState();
    const beforeCount = (await getJobsByPool("active")).length;

    await insertJobsWithoutGoalEffects([
      {
        id: "historical-import-1",
        roleTitle: "Historical Analyst",
        company: "Archive Co",
        location: "Remote",
        link: "",
        jobDescription: "Imported from curated workbook data.",
        timestamp: "2025-10-01T12:00:00.000Z",
        pool: "active",
        stage: "no_response",
        searchCycleLabel: null,
        comments: "Historical import",
        applyCountedDateKey: null,
        sourceType: "unknown",
        sourceConfidence: "high",
        extractionStatus: "confirmed"
      },
      {
        id: "historical-import-2",
        roleTitle: "Historical Rejected Analyst",
        company: "Archive Co",
        location: "Toronto, ON",
        link: "",
        jobDescription: "Imported from curated workbook data.",
        timestamp: "2025-11-01T12:00:00.000Z",
        pool: "rejected",
        stage: "rejected",
        searchCycleLabel: null,
        comments: "",
        applyCountedDateKey: null,
        sourceType: "unknown",
        sourceConfidence: "high",
        extractionStatus: "confirmed"
      }
    ]);

    const nextGoals = await getDailyGoalsState();
    const nextCount = (await getJobsByPool("active")).length;

    expect(nextGoals).toEqual(initialGoals);
    expect(nextCount).toBe(beforeCount + 1);
  });

  it("restores the default seed baseline when the environment is reset", async () => {
    await deleteJobRecord("seed-active-3");
    await updateDailyGoalState({
      goal: "apply",
      kind: "increment"
    });

    await resetCurrentEnvironmentToSeedState();

    const restoredActive = await getJobsByPool("active");
    const restoredGoals = await getDailyGoalsState();

    expect(restoredActive.some((job) => job.id === "seed-active-3")).toBe(true);
    expect(restoredGoals.goals.apply.target).toBe(DAILY_GOALS_DEFAULTS.apply.target);
    expect(restoredGoals.goals.connect.target).toBe(
      DAILY_GOALS_DEFAULTS.connect.target
    );
  });
});
