import { expect, test } from "@playwright/test";

// The production server under test requires JOB_DESK_ACCESS_TOKEN
// (see config/playwright.config.ts); present it as the session cookie.
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    {
      name: "job_desk_token",
      value: "e2e-access-token",
      url: baseURL ?? "http://127.0.0.1:3000"
    }
  ]);
});

test("saves a fully extracted job into Active", async ({ page, baseURL }) => {
  await page.goto("/");
  await expect(page.getByText("0 / 10").first()).toBeVisible();
  await page.getByPlaceholder("Paste a job link (or several) and press Enter").fill(
    `${baseURL}/mock-jobs/aurora-data-analyst`
  );
  await page.keyboard.press("Enter");

  await expect(page.getByText("Saved to Active").first()).toBeVisible();
  await expect(page.getByText("1 / 10").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Data Analyst" }).first()).toBeVisible();
  await page.goto("/active");
  await expect(page.getByText("Aurora Labs")).toBeVisible();
});

test("requires review when extraction is incomplete", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("Paste a job link (or several) and press Enter").fill(
    "https://www.linkedin.com/jobs/view/123456"
  );
  await page.keyboard.press("Enter");

  await expect(
    page.getByRole("heading", { name: "Review before saving" })
  ).toBeVisible();
  await expect(page.getByText("numeric job ID").first()).toBeVisible();
});

test("saves pasted job text without requiring a link", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Paste job text" }).click();
  const textarea = page.getByPlaceholder(
    "Paste job text. Enter to review, Shift+Enter for a new line."
  );
  await textarea.fill(`Req ID: P25-321635-2
Data Science Intern (Summer 2026)
Company: Federal Express Corporation
Location:
Remote
Description
As a FedEx Intern, you will be working on projects gaining valuable, real-world experience.`);
  await textarea.press("Enter");

  await expect(page.getByText("Saved to Active").first()).toBeVisible();
  await page.goto("/active");
  await expect(
    page.getByRole("link", { name: "Data Science Intern (Summer 2026)" }).first()
  ).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: "No saved posting link for Data Science Intern (Summer 2026)"
    })
  ).toBeVisible();
});

test("shows duplicate modal and respects cancel or continue", async ({ page, baseURL }) => {
  await page.goto("/");
  await page.getByPlaceholder("Paste a job link (or several) and press Enter").fill(
    `${baseURL}/mock-jobs/ibm-canada-associate-business-analyst-duplicate`
  );
  await page.keyboard.press("Enter");

  await expect(
    page.getByRole("heading", { name: "Possible duplicate" })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/active?cycle=older");
  await expect(page.getByText("IBM Canada").first()).toBeVisible();
});

test("Active shows the current cycle by default and keeps older cycles one click away", async ({
  page
}) => {
  await page.goto("/active");
  await expect(page.getByRole("link", { name: /^Search 02 \(\d+\)$/ })).toHaveAttribute(
    "aria-current",
    "page"
  );
  await expect(page.getByText("IBM Canada")).toHaveCount(0);

  const olderLink = page.getByRole("link", { name: /^Older cycles \(\d+\)$/ });
  await expect(olderLink).toBeVisible();
  await olderLink.click();
  await expect(page).toHaveURL(/\/active\?cycle=older/);
  await expect(page.getByText("IBM Canada").first()).toBeVisible();

  await page.getByPlaceholder("Search Active by company or role").fill("IBM");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/cycle=older/);
  await expect(page).toHaveURL(/q=IBM/);
  await expect(page.getByText("IBM Canada").first()).toBeVisible();

  await page.getByRole("link", { name: /^Search 02 \(\d+\)$/ }).click();
  await expect(page).toHaveURL(/\/active\?q=IBM$/);
  await expect(page.getByText("No matches in Active")).toBeVisible();

  // The same search points to the other lists that do have IBM records.
  const otherMatches = page.getByTestId("other-matches");
  await expect(otherMatches.getByRole("link", { name: /^Older cycles \(\d+\)$/ })).toBeVisible();
  await otherMatches.getByRole("link", { name: /^Rejected \(\d+\)$/ }).click();
  await expect(page).toHaveURL(/\/rejected\?q=IBM$/);
  await expect(page.getByText("IBM Canada").first()).toBeVisible();
});

test("search scans only active records", async ({ page }) => {
  await page.goto("/active");
  await page.getByPlaceholder("Search Active by company or role").fill("Canva");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/\/active\?q=Canva/);
  await expect(page.getByText("No matches in Active")).toBeVisible();
});

test("unknown Active record shows the not-found page with a 404", async ({ page }) => {
  const response = await page.goto("/active/does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByText("Active record not found")).toBeVisible();
  await page.getByRole("link", { name: "Back to Active" }).click();
  await expect(page).toHaveURL(/\/active$/);
});

test("unknown routes show the desk's own not-found page", async ({ page }) => {
  const response = await page.goto("/nowhere");
  expect(response?.status()).toBe(404);
  await expect(page.getByText("There is no page at this address")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Active" })).toBeVisible();
});

test("comments persist after blur", async ({ page }) => {
  await page.goto("/active?cycle=older");
  await page.getByRole("link", { name: "Business Analyst", exact: true }).click();
  const textarea = page.getByPlaceholder("Add a note...");
  await textarea.fill("Second round interview");
  await textarea.evaluate((element) => {
    (element as HTMLTextAreaElement).blur();
  });
  await page.reload();
  await expect(page.getByPlaceholder("Add a note...")).toHaveValue(
    "Second round interview"
  );
});

test("update by email archives manually", async ({ page }) => {
  await page.goto("/update-by-email");
  const rejectionText = `Hello,\n\nWe appreciate your interest in the Associate Business Analyst - Entry Level role with IBM Canada. After reviewing your background, we have chosen to move forward with other candidates.\n\nThank you again for applying.\n\nIBM Canada Recruiting`;
  const emailInput = page.getByLabel("Email text or job title and company");
  await emailInput.fill(rejectionText);
  await emailInput.press("Enter");
  await expect(
    page.getByRole("button", { name: "Archive to Rejected" }).first()
  ).toBeVisible();
  await expect(emailInput).toHaveValue("");
  await page.getByRole("button", { name: "Archive to Rejected" }).first().click();
  await expect(page.getByText("Moved to Rejected").first()).toBeVisible();
  await page.goto("/rejected");
  await expect(page.getByText("IBM Canada").first()).toBeVisible();
});

test("active records can be deleted from the detail page", async ({ page }) => {
  await page.goto("/active?cycle=older");
  await page.getByRole("link", { name: "Ops Research Scientist I", exact: true }).click();
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete record" }).click();
  // Deleting returns to the list view the record was opened from.
  await page.waitForURL("**/active?cycle=older");
  await expect(
    page.getByRole("link", { name: "Ops Research Scientist I", exact: true })
  ).toHaveCount(0);
});

test("Search Log drills into the interviewed subset of a cycle", async ({ page }) => {
  await page.goto("/search-log");
  const row = page.getByRole("region", { name: "Search 01" });
  const all = row.getByRole("button", { name: /^All [\d,]+$/ });
  const interviewed = row.getByRole("button", { name: /^Interviewed [\d,]+$/ });

  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(interviewed).toHaveAttribute("aria-pressed", "false");
  await expect(interviewed).toBeEnabled();

  await interviewed.click();

  await expect(interviewed).toHaveAttribute("aria-pressed", "true");
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await expect(
    row.locator('[data-node-label="round_1"]').getByText("Round 1")
  ).toBeVisible();
});

test("editing a cycle's saved story shows the new title", async ({ page }) => {
  await page.goto("/search-log");
  const story = page.getByTestId("search-cycle-story-search-02");
  await expect(story.getByText("No story written for Search 02 yet")).toBeVisible();

  await story.getByRole("button", { name: "Edit Search 02 story" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Search 02" });
  await dialog.getByLabel("Title").fill("Second search, narrower scope");
  await dialog.getByLabel("Main goals").fill("Senior analyst role\nStay in retail analytics");
  await dialog.getByLabel("Approach").fill("Fewer, better-targeted applications.");
  await dialog.getByRole("button", { name: "Save story" }).click();

  await expect(dialog).toBeHidden();
  await expect(
    story.getByRole("heading", { name: "Search 02: Second search, narrower scope" })
  ).toBeVisible();
  await expect(story.getByText("Senior analyst role")).toBeVisible();
  await expect(story.getByText("Fewer, better-targeted applications.")).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Search 02: Second search, narrower scope" })
  ).toBeVisible();
});

// Keep this after every test that expects Search 02 to be current: it moves
// the working set to a new cycle for the rest of the run (the e2e store is
// wiped before the next `pnpm test:e2e`). Only the capture tests follow it.
test("starting a new search cycle routes new records to it", async ({ page }) => {
  await page.goto("/search-log");
  await page.getByRole("button", { name: "Start a new search cycle" }).click();
  const dialog = page.getByRole("dialog", { name: "Start a new search cycle" });
  await expect(dialog.getByLabel("Label")).toHaveValue("Search 03");
  await dialog.getByRole("button", { name: "Start cycle" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("search-cycle-story-search-03")).toBeVisible();
  // The previous cycle is closed the day before the new one starts.
  await expect(
    page.getByTestId("search-cycle-story-search-02").getByText(/^Apr 3, 2026 to /)
  ).toBeVisible();

  await page.goto("/active");
  await expect(page.getByRole("link", { name: /^Search 03 \(\d+\)$/ })).toBeVisible();
  await expect(page.getByText("No Active records in Search 03 yet")).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "Paste job text" }).click();
  await page
    .getByPlaceholder(
      "Paste job text. Enter to review, Shift+Enter for a new line."
    )
    .fill(`Req ID: HM-2026-07
Growth Analyst
Company: Harbor Metrics
Location:
Remote
Description
As a Growth Analyst at Harbor Metrics, you will own the weekly funnel read, build experiment readouts, and brief the growth team.
Preferred Qualifications
SQL`);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved to Active").first()).toBeVisible();

  await page.goto("/active");
  await expect(page.getByRole("link", { name: "Search 03 (1)" })).toHaveAttribute(
    "aria-current",
    "page"
  );
  await expect(page.getByText("Harbor Metrics")).toBeVisible();
  await expect(page.getByText("IBM Canada")).toHaveCount(0);

  await page.goto("/search-log");
  await expect(page.getByRole("region", { name: "Search 03" })).toBeVisible();
});

// "From open page": the job page and the desk are different origins here
// too (localhost vs 127.0.0.1), so this exercises the real window hand-off.
async function readBookmarkletScript(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "From open page" }).click();
  const link = page.getByTestId("capture-bookmarklet");
  await expect(link).toHaveAttribute("href", /^javascript:/);
  const href = (await link.getAttribute("href")) ?? "";
  return decodeURIComponent(href.slice("javascript:".length));
}

function jobPageUrl(baseURL: string | undefined) {
  const url = new URL(baseURL ?? "http://127.0.0.1:3000");
  url.hostname = "localhost";
  url.pathname = "/mock-jobs/aurora-data-analyst";
  return url.toString();
}

test("captures an open job page into review and keeps notes apart from the description", async ({
  page,
  context,
  baseURL
}) => {
  const script = await readBookmarkletScript(page);
  expect(script).not.toContain("e2e-access-token");

  const jobPage = await context.newPage();
  await jobPage.goto(jobPageUrl(baseURL));

  const capture = async () => {
    const [desk] = await Promise.all([
      context.waitForEvent("page"),
      jobPage.evaluate(script)
    ]);
    const review = desk.getByRole("dialog", { name: "Review before saving" });
    await expect(review).toBeVisible();
    return { desk, review };
  };

  // Every field was read from the page, and it still stops at review.
  const first = await capture();
  expect(new URL(first.desk.url()).search).toBe("");
  await expect(first.review.getByLabel("Role Title")).toHaveValue("Data Analyst");
  await expect(first.review.getByLabel("Company")).toHaveValue("Aurora Labs");
  await expect(first.review.getByLabel("Job Description")).toHaveValue(
    /Analyze growth funnels, build recurring KPI reporting/
  );
  await expect(first.review.getByLabel("Link")).toHaveValue(/localhost.*aurora-data-analyst/);
  await first.review
    .getByLabel("Notes")
    .fill("Applied 2026-11-18 with resume_v7.pdf");
  await first.review.getByRole("button", { name: "Save to Active" }).click();

  // The first test of this run already saved this posting from its link, so
  // the existing duplicate check may step in; say yes once to get a record.
  const duplicate = first.desk.getByRole("heading", { name: "Possible duplicate" });
  const saved = first.desk.getByText("Saved to Active").first();
  await expect(duplicate.or(saved).first()).toBeVisible();
  if (await duplicate.isVisible()) {
    await first.desk.getByRole("button", { name: "Save anyway" }).click();
  }
  await expect(saved).toBeVisible();

  await first.desk.getByRole("link", { name: "Data Analyst" }).first().click();
  await expect(first.desk.getByPlaceholder("Add a note...")).toHaveValue(
    "Applied 2026-11-18 with resume_v7.pdf"
  );
  const description = first.desk
    .getByRole("heading", { name: "Job description" })
    .locator("xpath=following-sibling::div[1]");
  await expect(description).toContainText(
    "Analyze growth funnels, build recurring KPI reporting"
  );
  await expect(description).not.toContainText("Applied 2026-11-18");
  await first.desk.close();

  // Sending the same page again is caught, not saved twice.
  const second = await capture();
  await second.review.getByRole("button", { name: "Save to Active" }).click();
  await expect(
    second.desk.getByRole("heading", { name: "Possible duplicate" })
  ).toBeVisible();
  await second.desk.getByRole("button", { name: "Cancel" }).click();
  await expect(second.desk.getByText("Saved to Active")).toHaveCount(0);
});

test("refuses a capture from a signed-out browser", async ({ page, browser, baseURL }) => {
  const script = await readBookmarkletScript(page);

  const signedOut = await browser.newContext();
  try {
    const response = await signedOut.request.post(
      `${baseURL ?? "http://127.0.0.1:3000"}/api/capture`,
      {
        data: {
          type: "job-desk-capture",
          url: "https://example.com/jobs/1",
          title: "Data Analyst",
          text: "A posting body.",
          html: ""
        }
      }
    );
    expect(response.status()).toBe(401);

    // The bookmarklet itself lands on the sign-in page, with no draft shown.
    const jobPage = await signedOut.newPage();
    await jobPage.goto(jobPageUrl(baseURL));
    const [desk] = await Promise.all([
      signedOut.waitForEvent("page"),
      jobPage.evaluate(script)
    ]);
    await expect(desk).toHaveURL(/\/login$/);
    await expect(desk.getByRole("heading", { name: "Enter the access token" })).toBeVisible();
    await expect(desk.getByRole("dialog")).toHaveCount(0);
  } finally {
    await signedOut.close();
  }
});

test("Data Fixes lists suggested cleanups without changing anything on load", async ({
  page
}) => {
  await page.goto("/data-fixes");
  await expect(page.getByRole("heading", { name: "Data fixes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Suggested fixes \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Needs a manual look \(\d+\)$/ })).toBeVisible();
});

test("pasting several links saves each one in turn", async ({ page, baseURL }) => {
  await page.goto("/");
  await page
    .getByPlaceholder("Paste a job link (or several) and press Enter")
    .fill(`${baseURL}/mock-jobs/aurora-data-analyst ${baseURL}/mock-jobs/zuru-business-analyst`);
  await page.keyboard.press("Enter");

  // Aurora Labs was saved by an earlier test, so its link stops the queue on
  // the duplicate warning; skipping it moves on to the next link.
  await expect(page.getByRole("heading", { name: "Possible duplicate" })).toBeVisible();
  await expect(page.getByTestId("link-batch-progress")).toHaveText("Link 1 of 2 · 1 waiting");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  // The ZURU link may or may not be flagged as a duplicate of the seeded
  // ZURU Toys Business Analyst, depending on which earlier tests ran; if it
  // is, saving it anyway ends the batch.
  await expect(page.getByTestId("link-batch-progress")).toHaveText("Link 2 of 2");
  const finished = page.getByText("Finished 2 links").first();
  const saveAnyway = page.getByRole("button", { name: "Save anyway" });
  // The cancelled warning can still be fading out at this point, so a
  // visible "Save anyway" may belong to it; retry until the batch finishes.
  await expect(async () => {
    if (await finished.isVisible()) {
      return;
    }
    await saveAnyway.click({ timeout: 1_000 });
    await expect(finished).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.goto("/active?q=ZURU");
  await expect(page.getByRole("link", { name: "Business Analyst", exact: true }).first()).toBeVisible();
});

test("review modal keeps its field order and confirms URL hints in one click", async ({
  page
}) => {
  await page.goto("/");
  await page
    .getByPlaceholder("Paste a job link (or several) and press Enter")
    .fill("https://www.linkedin.com/jobs/view/business-analyst-at-acme-robotics-4012345678");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Review before saving" })).toBeVisible();

  const dialog = page.getByRole("dialog");
  const labelsBefore = await dialog.locator("p.text-sm.font-semibold").allTextContents();
  await expect(dialog.getByText("came from the link and should be checked")).toHaveCount(2);
  await dialog.getByTestId("confirm-all-derived").click();
  await expect(dialog.getByText("came from the link and should be checked")).toHaveCount(0);
  await dialog.getByLabel("Location").fill("Remote");
  const labelsAfter = await dialog.locator("p.text-sm.font-semibold").allTextContents();
  expect(labelsAfter).toEqual(labelsBefore);
});

test("Email Match batch lists candidates per email and archives the ticked ones", async ({
  page
}) => {
  await page.goto("/update-by-email");
  const emailInput = page.getByLabel("Email text or job title and company");
  await emailInput.fill(
    "Thank you for applying to the Supply Chain Data Analyst role with Northgate Logistics. We have chosen other candidates.\n---\nThis note is about nothing we track at all."
  );
  await emailInput.press("Enter");

  const batch = page.getByTestId("email-batch");
  await expect(batch.getByText("Email 1")).toBeVisible();
  await expect(batch.getByText("Email 2")).toBeVisible();
  await expect(batch.getByText("No Active match.")).toBeVisible();
  await page.getByRole("button", { name: "Archive 1 selected to Rejected" }).click();
  await expect(page.getByText("Moved 1 to Rejected").first()).toBeVisible();
});

test("application details save on the detail page and feed the Search Log breakdown", async ({
  page
}) => {
  await page.goto("/active?cycle=older");
  await page.getByRole("link", { name: "Business Analyst", exact: true }).click();

  const details = page.getByTestId("application-details");
  await details.getByLabel("Found on").selectOption("company_site");
  await details.getByLabel("Tailored resume file").fill("Ke_Shi_Resume_Test_BA_1.pdf");
  await details.getByLabel("Posting published on").fill("2026-01-05");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Details saved").first()).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("application-details").getByLabel("Found on")).toHaveValue(
    "company_site"
  );
  await expect(
    page.getByTestId("application-details").getByLabel("Tailored resume file")
  ).toHaveValue("Ke_Shi_Resume_Test_BA_1.pdf");

  await page.goto("/search-log");
  const breakdown = page.getByTestId("search-log-breakdowns-search-01");
  await breakdown.getByText("Breakdown by channel, resume and days to apply").click();
  await expect(breakdown.getByRole("rowheader", { name: "Company site" })).toBeVisible();
  await expect(breakdown.getByRole("rowheader", { name: "Tailored resume", exact: true })).toBeVisible();
});
