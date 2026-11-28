import { describe, expect, it } from "vitest";
import { findEmailMatches, findRoleCompanyMatches } from "@/lib/emailMatching";
import { seedActiveJobs } from "@/lib/seed";
import type { JobRecord } from "@/lib/types";

describe("findEmailMatches", () => {
  it("returns likely Active matches for a rejection email", () => {
    const matches = findEmailMatches(
      "Thank you for applying to the Associate Business Analyst - Entry Level role at IBM Canada. We will not move forward.",
      seedActiveJobs
    );

    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.record.company).toBe("IBM Canada");
  });

  it("does not bias score by recency when semantic overlap is identical", () => {
    const template = seedActiveJobs[0] as JobRecord;
    const older: JobRecord = {
      ...template,
      id: "older",
      roleTitle: "Senior Associate, Data Scientist - Applied AI",
      company: "Capital One",
      location: "McLean, Virginia, United States",
      jobDescription:
        "Applied AI role focused on credit modeling, experimentation, and production analytics.",
      timestamp: "2025-11-19T04:48:23.217Z"
    };
    const recent: JobRecord = {
      ...older,
      id: "recent",
      timestamp: "2026-03-16T04:48:23.217Z"
    };

    const matches = findEmailMatches(
      "Thank you for taking the time to apply to the Senior Associate, Data Scientist - Applied AI role at Capital One. We have decided to move forward with other candidates.",
      [older, recent]
    );

    const olderMatch = matches.find((item) => item.record.id === "older");
    const recentMatch = matches.find((item) => item.record.id === "recent");

    expect(olderMatch).toBeDefined();
    expect(recentMatch).toBeDefined();
    expect(olderMatch?.score).toBe(recentMatch?.score);
    expect(
      matches.flatMap((item) => item.reasons).includes("Saved recently")
    ).toBe(false);
  });
});

describe("findRoleCompanyMatches", () => {
  const base = seedActiveJobs[0] as JobRecord;
  const make = (id: string, roleTitle: string, company: string, timestamp = base.timestamp) =>
    ({ ...base, id, roleTitle, company, timestamp }) satisfies JobRecord;

  const records = [
    make("walmart", "Data Analyst II", "Walmart Inc."),
    make("jpm", "Business Analyst - Corporate & Investment Bank", "JPMorgan Chase & Co."),
    make("amazon", "Business Analyst II - AMZ10563821", "Amazon"),
    make("other-data", "Data Analyst II", "DHL Supply Chain"),
    make("other-ba", "Business Analyst II", "Petco")
  ];

  it("matches a company typed by its short name or alias", () => {
    expect(findRoleCompanyMatches("Data Analyst II Walmart", records)[0]?.record.id).toBe(
      "walmart"
    );
    expect(findRoleCompanyMatches("Business Analyst JP Morgan", records)[0]?.record.id).toBe(
      "jpm"
    );
  });

  it("ranks the company match above records that only share role words", () => {
    const matches = findRoleCompanyMatches("Business Analyst II Amazon", records);
    expect(matches[0]?.record.id).toBe("amazon");
    expect(matches[0]?.reasons).toContain("Company matches");
    expect(matches.findIndex((match) => match.record.id === "other-ba")).toBeGreaterThan(0);
  });

  it("does not let a long title push the right record down", () => {
    const matches = findRoleCompanyMatches("Business Analyst JPMorgan", records);
    expect(matches[0]?.record.id).toBe("jpm");
  });

  it("finds a record by company alone", () => {
    expect(findRoleCompanyMatches("Petco", records).map((match) => match.record.id)).toEqual([
      "other-ba"
    ]);
  });

  it("returns nothing for unrelated text", () => {
    expect(findRoleCompanyMatches("Pastry Chef Le Bernardin", records)).toEqual([]);
  });
});
