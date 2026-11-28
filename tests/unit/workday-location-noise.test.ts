import { describe, expect, it } from "vitest";
import { cleanLocationNoise, hasWorkdayHeaderNoise } from "@/lib/field-noise";

describe("Workday header noise in locations", () => {
  const cases: Array<[string, string]> = [
    [
      "remote type Hybrid locations STORE SUPPORT CENTER, ATLANTA - 9090",
      "STORE SUPPORT CENTER, ATLANTA"
    ],
    [
      "locations McLean, VA Richmond, VA Anytown, IL Chicago, IL time type Full time posted on Posted 3 Days Ago job requisition id R233484",
      "McLean, VA · Richmond, VA · Anytown, IL · Chicago, IL"
    ],
    [
      "remote type Office - Flexible locations Texas - Austin Illinois - Chicago time type Full time posted on Posted Yesterday job requisition id JR330837",
      "Texas - Austin Illinois - Chicago"
    ],
    [
      "Senior Data Analyst Apply locations Bentonville, AR time type Full time posted on Posted Today time left to apply End Date: February 10, 2026 (10 days left to apply) job requisition id R-2397586",
      "Bentonville, AR"
    ],
    [
      "remote type Remote locations Atlanta, GA San Jose, CA time type Full time",
      "Atlanta, GA · San Jose, CA"
    ],
    ["undefined:Irving, Texas, 75063-6023", "Irving, Texas, 75063-6023"],
    [
      "locations locations Plano, TX Wilmington, DE St Cloud, MN",
      "Plano, TX · Wilmington, DE · St Cloud, MN"
    ],
    [
      "locations Plano, TX · Wilmington, DE · St Cloud, MN",
      "Plano, TX · Wilmington, DE · St Cloud, MN"
    ],
    [
      "Mount Laurel, New Jersey Greenville, South Carolina Wilmington, Delaware Fort Lauderdale, Florida Jacksonville, Florida View Fewer Locations locations New York, New York Charlotte, North Carolina Lewiston, Maine Boston, Massachusetts Vienna, Virginia Portland, Maine",
      "Mount Laurel, New Jersey Greenville, South Carolina Wilmington, Delaware Fort Lauderdale, Florida Jacksonville, Florida · New York, New York Charlotte, North Carolina Lewiston, Maine Boston, Massachusetts Vienna, Virginia Portland, Maine"
    ],
    ["LocationN56 W17000 Ridgewood Dr, Menomonee Falls, WI 53051", "N56 W17000 Ridgewood Dr, Menomonee Falls, WI 53051"]
  ];

  it.each(cases)("cleans %s", (input, expected) => {
    expect(cleanLocationNoise(input)).toBe(expected);
  });

  it.each(cases)("one pass is enough for %s", (input) => {
    const once = cleanLocationNoise(input);
    expect(cleanLocationNoise(once)).toBe(once);
  });

  it("leaves ordinary locations alone", () => {
    for (const value of [
      "Newnan, Georgia, United States",
      "Atlanta, GA",
      "Remote",
      "Locations vary",
      "Fort Smith, AR - Old Greenwood Campus"
    ]) {
      expect(cleanLocationNoise(value)).toBe(value);
      expect(hasWorkdayHeaderNoise(value)).toBe(false);
    }
  });
});

describe("company chrome", () => {
  it.each([
    ["CVS Health Share Show more options", "CVS Health"],
    ["Company logo for, 1-800-FLOWERS.COM, INC.. 1-800-FLOWERS.COM, INC.", "1-800-FLOWERS.COM, INC."],
    ["Company logo for, CGI. CGI", "CGI"],
    ["Data Analyst in Collierville, Tennessee | FedEx Careers", "FedEx"],
    ["Wal-Mart.com United States,", "Wal-Mart.com United States"],
    ["The Home Depot", "The Home Depot"]
  ])("cleans %s", async (input, expected) => {
    const { cleanCompanyNoise } = await import("@/lib/field-noise");
    expect(cleanCompanyNoise(input)).toBe(expected);
  });
});
