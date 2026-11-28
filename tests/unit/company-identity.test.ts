import { describe, expect, it } from "vitest";
import {
  companyKey,
  companySearchVariants,
  hasCompanyAliases,
  isSameCompany
} from "@/lib/company-identity";

describe("companyKey", () => {
  it("joins spellings of the same employer", () => {
    const groups = [
      ["Walmart", "Walmart Inc.", "Wal-Mart Transportation", "Wal-Mart.com United States,", "Walmart Data Ventures"],
      ["JPMorganChase", "JPMorgan Chase", "JPMorgan", "JPMorganChase Share Show more options"],
      ["The Home Depot", "Home Depot", "HOME DEPOT MANAGEMENT COMPANY,"],
      ["Federal Express Corporation", "FedEx"],
      ["Amazon", "Amazon.jobs", "Amazon Web Services (AWS)"],
      ["Ross Stores", "Ross Stores, Inc."],
      ["Victoria's Secret & Co.", "Victoria’s Secret & Co."],
      ["Medline Industries, LP", "Medline Industries"],
      ["TikTok", "Tiktok"]
    ];

    for (const group of groups) {
      const keys = new Set(group.map(companyKey));
      expect(keys.size, group.join(" / ")).toBe(1);
    }
  });

  it("keeps different employers apart", () => {
    expect(isSameCompany("American Airlines", "American Express")).toBe(false);
    expect(isSameCompany("Boston Scientific", "Boston Dynamics")).toBe(false);
    expect(isSameCompany("Target", "Targeted Victory")).toBe(false);
    expect(isSameCompany("Michaels Stores", "Michael Page")).toBe(false);
    expect(companyKey("")).toBe("");
  });

  it("lists alias spellings for search", () => {
    const variants = companySearchVariants("Walmart");
    expect(variants).toEqual(expect.arrayContaining(["walmart", "wal-mart", "wal mart"]));
    expect(hasCompanyAliases("walmart")).toBe(true);
    expect(hasCompanyAliases("Ross Stores")).toBe(false);
    expect(hasCompanyAliases("Wal-Mart")).toBe(true);
    expect(hasCompanyAliases("walmart pricing analyst")).toBe(false);
    expect(companySearchVariants("Ross Stores, Inc.")).toEqual(
      expect.arrayContaining(["ross stores, inc.", "ross stores"])
    );
  });
});
