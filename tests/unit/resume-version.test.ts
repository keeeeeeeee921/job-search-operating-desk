import { describe, expect, it } from "vitest";
import { buildResumeVersionStats, normalizeResumeVersion } from "@/lib/resume-version";

describe("normalizeResumeVersion", () => {
  it("accepts only the known versions", () => {
    expect(normalizeResumeVersion("DE/BI")).toBe("DE/BI");
    expect(normalizeResumeVersion("Example_Resume.pdf")).toBeNull();
    expect(normalizeResumeVersion("")).toBeNull();
    expect(normalizeResumeVersion(undefined)).toBeNull();
  });
});

describe("buildResumeVersionStats", () => {
  it("counts outcomes per version and leaves out records without one", () => {
    const stats = buildResumeVersionStats([
      { pool: "active", stage: "no_response", resumeFile: "DA" },
      { pool: "rejected", stage: "rejected", resumeFile: "DA" },
      { pool: "rejected", stage: "round_1", resumeFile: "DA" },
      { pool: "active", stage: "screening_oa", resumeFile: "DS" },
      { pool: "active", stage: "offer", resumeFile: "Example_Resume.pdf" },
      { pool: "rejected", stage: "rejected", resumeFile: "" }
    ]);

    expect(stats).toEqual({
      versions: [
        { version: "DA", applied: 3, screening: 1, rejected: 2 },
        { version: "DS", applied: 1, screening: 1, rejected: 0 }
      ],
      unrecorded: 2
    });
  });
});
