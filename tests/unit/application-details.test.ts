import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn()
}));

import { updateApplicationDetails } from "@/app/actions";
import {
  daysToApply,
  daysToApplyBucket,
  inferApplicationChannel,
  normalizePostedDate
} from "@/lib/application-details";
import {
  getActiveJobById,
  insertJobsWithoutGoalEffects,
  resetDatabaseForTests
} from "@/lib/db/repository";
import { buildSearchLogBreakdowns } from "@/lib/search-log-analytics";
import type { JobRecord } from "@/lib/types";

delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
delete process.env.VERCEL;
delete process.env.JOB_DESK_ACCESS_TOKEN;
process.env.JOB_DESK_DB_DIR = ".data/job-desk-vitest-application-details";

describe("application details helpers", () => {
  it("infers the channel only from Jobright and LinkedIn links", () => {
    expect(inferApplicationChannel("https://jobright.ai/jobs/info/123")).toBe("jobright");
    expect(inferApplicationChannel("https://www.linkedin.com/jobs/view/1")).toBe("linkedin");
    expect(inferApplicationChannel("https://walmart.wd5.myworkdayjobs.com/x")).toBeNull();
    expect(inferApplicationChannel("")).toBeNull();
  });

  it("accepts only real calendar dates", () => {
    expect(normalizePostedDate("2026-11-20")).toBe("2026-11-20");
    expect(normalizePostedDate("2026-02-30")).toBeNull();
    expect(normalizePostedDate("11/20/2026")).toBeNull();
  });

  it("counts days from posting to saving", () => {
    const timestamp = "2026-11-22T15:00:00.000Z";
    expect(daysToApply({ postedDate: "2026-11-22", timestamp })).toBe(0);
    expect(daysToApply({ postedDate: "2026-11-15", timestamp })).toBe(7);
    expect(daysToApply({ postedDate: null, timestamp })).toBeNull();
    expect(daysToApplyBucket(0)).toBe("same_day");
    expect(daysToApplyBucket(2)).toBe("1_2");
    expect(daysToApplyBucket(7)).toBe("3_7");
    expect(daysToApplyBucket(8)).toBe("8_plus");
  });

  it("groups a cycle by channel, resume and days to apply", () => {
    const base = {
      timestamp: "2026-11-22T15:00:00.000Z",
      pool: "active" as const,
      searchCycleLabel: "Search 02",
      company: "X"
    };
    const breakdowns = buildSearchLogBreakdowns([
      { ...base, stage: "screening_oa", channel: "jobright", resumeFile: "a.pdf", postedDate: "2026-11-22" },
      { ...base, stage: "no_response", channel: "jobright", resumeFile: "", postedDate: "2026-11-10" },
      { ...base, stage: "rejected", channel: null, resumeFile: "" }
    ]);

    expect(breakdowns.byChannel).toEqual([
      { key: "jobright", label: "Jobright", applied: 2, screened: 1 },
      { key: "unset", label: "Not recorded", applied: 1, screened: 0 }
    ]);
    expect(breakdowns.byResume.find((row) => row.key === "tailored")).toMatchObject({
      applied: 1,
      screened: 1
    });
    expect(breakdowns.byDaysToApply.map((row) => [row.key, row.applied])).toEqual([
      ["same_day", 1],
      ["8_plus", 1],
      ["unknown", 1]
    ]);
  });
});

describe("updateApplicationDetails", () => {
  beforeEach(async () => {
    await resetDatabaseForTests();
  });

  it("saves the details and rejects an impossible date", async () => {
    const record: JobRecord = {
      id: "details-target",
      roleTitle: "Data Analyst",
      company: "Details Co",
      location: "Remote",
      link: "",
      jobDescription: "Analytics.",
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
    await insertJobsWithoutGoalEffects([record]);

    const result = await updateApplicationDetails(record.id, {
      channel: "company_site",
      resumeFile: "  Ke_Shi_Resume_Details_DA_1.pdf ",
      postedDate: "2026-11-20"
    });
    expect(result).toEqual({ ok: true });
    expect(await getActiveJobById(record.id)).toMatchObject({
      channel: "company_site",
      resumeFile: "Ke_Shi_Resume_Details_DA_1.pdf",
      postedDate: "2026-11-20"
    });

    const bad = await updateApplicationDetails(record.id, {
      channel: "company_site",
      resumeFile: "",
      postedDate: "2026-02-30"
    });
    expect(bad.ok).toBe(false);
  });
});
