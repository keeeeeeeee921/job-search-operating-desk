import { beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/records/search/route";
import { insertJobsWithoutGoalEffects, resetDatabaseForTests } from "@/lib/db/repository";
import type { JobRecord } from "@/lib/types";

delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
delete process.env.VERCEL;
process.env.JOB_DESK_DB_DIR = ".data/job-desk-vitest-records-search";

function record(overrides: Partial<JobRecord> & Pick<JobRecord, "id" | "company">): JobRecord {
  return {
    roleTitle: "Data Analyst",
    location: "Chicago, Illinois, United States",
    link: "https://example.com/job",
    jobDescription: "Build reporting for store operations.",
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

describe("GET /api/records/search", () => {
  beforeEach(async () => {
    await resetDatabaseForTests();
  });

  it("answers several queries in one request with per-list counts", async () => {
    await insertJobsWithoutGoalEffects([
      record({ id: "route-a", company: "Harbor Lane Goods" }),
      record({ id: "route-b", company: "Harbor Lane Goods", pool: "rejected", stage: "rejected" }),
      record({ id: "route-c", company: "Copperleaf Media", pool: "rejected", stage: "round_2" })
    ]);

    const response = await GET(
      new Request(
        "http://localhost/api/records/search?q=Harbor%20Lane&q=Copperleaf&q=Nobody%20Here&q=Harbor%20Lane"
      )
    );
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      results: Array<{
        query: string;
        counts: Record<string, number>;
        records: Array<{ id: string; pool: string; stage: string }>;
      }>;
    };

    expect(body.results.map((result) => result.query)).toEqual([
      "Harbor Lane",
      "Copperleaf",
      "Nobody Here"
    ]);
    expect(body.results[0]?.counts.rejected).toBe(1);
    expect(body.results[0]?.records).toHaveLength(2);
    expect(body.results[1]?.records[0]).toMatchObject({
      id: "route-c",
      pool: "rejected",
      stage: "round_2"
    });
    expect(body.results[2]?.records).toHaveLength(0);
  });

  it("rejects a request without a query", async () => {
    const response = await GET(new Request("http://localhost/api/records/search"));
    expect(response.status).toBe(400);
  });
});
