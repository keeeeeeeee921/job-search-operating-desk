import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn()
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn()
}));

import { applyDataFixes } from "@/app/data-fixes/actions";
import { planDataFixes } from "@/lib/data-fixes";
import {
  applyStoredIdentityCleanup,
  planStoredIdentityCleanup,
  restoreIdentityFields
} from "@/lib/server/identity-cleanup";
import {
  getIdentityRecords,
  insertJobsWithoutGoalEffects,
  resetDatabaseForTests
} from "@/lib/db/repository";
import type { JobRecord } from "@/lib/types";

delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
delete process.env.VERCEL;
process.env.JOB_DESK_DB_DIR = ".data/job-desk-vitest-data-fixes";

function record(overrides: Partial<JobRecord> & Pick<JobRecord, "id">): JobRecord {
  return {
    roleTitle: "Data Analyst",
    company: "Clean Co",
    location: "Atlanta, GA",
    link: "",
    jobDescription: "Analytics.",
    timestamp: new Date(Date.now() - 60_000).toISOString(),
    pool: "rejected",
    stage: "rejected",
    searchCycleLabel: null,
    comments: "",
    applyCountedDateKey: null,
    sourceType: "company",
    sourceConfidence: "high",
    extractionStatus: "confirmed",
    ...overrides
  };
}

async function runAction(ids: string[]) {
  const form = new FormData();
  ids.forEach((id) => form.append("id", id));
  await applyDataFixes(form);
}

describe("data fixes", () => {
  beforeEach(async () => {
    await resetDatabaseForTests();
    await insertJobsWithoutGoalEffects([
      record({
        id: "fix-workday",
        company: "The Home Depot",
        location: "remote type Hybrid locations STORE SUPPORT CENTER, ATLANTA - 9090"
      }),
      record({ id: "fix-linkedin", company: "CVS Health Share Show more options" }),
      record({ id: "fix-manual", company: "The Operations Analyst" }),
      record({ id: "fix-clean" })
    ]);
  });

  it("plans automatic fixes and lists values that need a person", async () => {
    const plan = planDataFixes(await getIdentityRecords());
    const ids = plan.fixes.map((fix) => fix.record.id);

    expect(ids).toEqual(expect.arrayContaining(["fix-workday", "fix-linkedin"]));
    expect(ids).not.toContain("fix-clean");
    expect(plan.manualChecks.map((check) => check.record.id)).toContain("fix-manual");
  });

  it("writes only the ticked records", async () => {
    await runAction(["fix-workday"]);

    const byId = new Map((await getIdentityRecords()).map((item) => [item.id, item]));
    expect(byId.get("fix-workday")?.location).toBe("STORE SUPPORT CENTER, ATLANTA");
    expect(byId.get("fix-linkedin")?.company).toBe("CVS Health Share Show more options");
  });

  it("bulk cleanup changes only fixable records and can be undone", async () => {
    const before = new Map((await getIdentityRecords()).map((item) => [item.id, item]));
    const backup = await applyStoredIdentityCleanup(await planStoredIdentityCleanup());

    expect(backup.entries.map((entry) => entry.id).sort()).toEqual(["fix-linkedin", "fix-workday"]);
    const after = new Map((await getIdentityRecords()).map((item) => [item.id, item]));
    expect(after.get("fix-workday")?.location).toBe("STORE SUPPORT CENTER, ATLANTA");
    expect(after.get("fix-manual")).toEqual(before.get("fix-manual"));
    expect((await planStoredIdentityCleanup()).fixes).toHaveLength(0);

    await restoreIdentityFields(backup);
    expect(await getIdentityRecords()).toEqual([...before.values()]);
  });
});
