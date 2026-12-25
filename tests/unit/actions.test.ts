import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn()
}));

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieJar.has(name) ? { name, value: cookieJar.get(name) } : undefined
  })
}));

delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
delete process.env.VERCEL;
process.env.JOB_DESK_DB_DIR = ".data/job-desk-vitest";
// CI exports JOB_DESK_ACCESS_TOKEN for the e2e server; these tests set it
// explicitly where they need it, so start every test without one.
delete process.env.JOB_DESK_ACCESS_TOKEN;

describe("server actions", () => {
  beforeEach(async () => {
    delete process.env.JOB_DESK_ACCESS_TOKEN;
    const { resetDatabaseForTests } = await import("@/lib/db/repository");
    await resetDatabaseForTests();
  });

  afterEach(() => {
    cookieJar.clear();
    delete process.env.JOB_DESK_ACCESS_TOKEN;
  });

  it("saves a pasted job text record without a link", async () => {
    const { createJobFromText } = await import("@/app/actions");
    const result = await createJobFromText(`
Req ID: P25-321635-2
Data Science Intern (Summer 2026)
Student Programs
Company: Federal Express Corporation
Location:
Remote
Description
As a FedEx Intern, you will be working on projects gaining valuable, real-world experience in a professional environment.
Preferred Qualifications
Python
    `);

    expect(result.status).toBe("saved");
    if (result.status === "saved") {
      expect(result.record.company).toBe("Federal Express Corporation");
      expect(result.record.link).toBe("");
    }
  });

  it("returns duplicate candidates when the same pasted text is saved twice", async () => {
    const { createJobFromText } = await import("@/app/actions");
    const text = `
Senior Data Analyst
Company: Duplicate Check Corp
Location: Austin, TX
Description
Build reporting with SQL and Python for the operations team.
    `;

    expect((await createJobFromText(text)).status).toBe("saved");
    expect((await createJobFromText(text)).status).toBe("duplicate");
  });

  it("saves the reviewed resume version and keeps it after rejection", async () => {
    const { archiveJobToRejected, createJobFromText, saveReviewedJob, updateActiveJobResumeVersion } =
      await import("@/app/actions");
    const { getAllRecords, searchAllRecords } = await import("@/lib/db/repository");
    const review = await createJobFromText("Data Analyst at Example Corp");
    if (review.status !== "review") throw new Error("expected a review draft");

    const saved = await saveReviewedJob(
      {
        ...review.draft,
        roleTitle: "Data Analyst",
        company: "Quillfeather Example",
        location: "Remote",
        jobDescription: "SQL reporting.",
        resumeVersion: "DA"
      },
      true
    );
    if (saved.status !== "saved") throw new Error("expected a saved record");
    expect(saved.record.resumeFile).toBe("DA");

    expect(await updateActiveJobResumeVersion(saved.record.id, "DE/BI")).toEqual({ ok: true });
    expect(await archiveJobToRejected(saved.record.id)).toEqual({ ok: true });

    const stored = (await getAllRecords()).find((record) => record.id === saved.record.id);
    expect(stored).toMatchObject({ pool: "rejected", resumeFile: "DE/BI" });
    const { records } = await searchAllRecords({ query: "Quillfeather" });
    expect(records[0]).toMatchObject({ pool: "rejected", resumeVersion: "DE/BI" });
  });

  it("refuses writes without a matching access cookie when a token is configured", async () => {
    process.env.JOB_DESK_ACCESS_TOKEN = "unit-test-token";
    const { createJobFromText, updateActiveJobStage } = await import(
      "@/app/actions"
    );

    const created = await createJobFromText("Data Analyst at Example Corp");
    expect(created.status).toBe("blocked");

    const staged = await updateActiveJobStage("seed-active-1", "round_1");
    expect(staged).toEqual({ ok: false, error: expect.stringContaining("access token") });
  });

  it("accepts writes when the access cookie matches the configured token", async () => {
    process.env.JOB_DESK_ACCESS_TOKEN = "unit-test-token";
    cookieJar.set("job_desk_token", "unit-test-token");
    const { updateActiveJobStage } = await import("@/app/actions");

    const staged = await updateActiveJobStage("seed-active-1", "round_1");
    expect(staged).toEqual({ ok: true });
  });
});
