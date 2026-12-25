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

test("requires review when extraction is incomplete", async ({ page }) => {
  await page.goto("/");
  await page
    .getByPlaceholder("Paste job text. Enter to review, Shift+Enter for a new line.")
    .fill("Data Analyst at Example Corp");
  await page.keyboard.press("Enter");

  await expect(
    page.getByRole("heading", { name: "Review before saving" })
  ).toBeVisible();
});

test("saves pasted job text without requiring a link", async ({ page }) => {
  await page.goto("/");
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

test("shows duplicate modal and respects cancel or continue", async ({ page }) => {
  await page.goto("/");
  const textarea = page.getByPlaceholder(
    "Paste job text. Enter to review, Shift+Enter for a new line."
  );
  const posting = `Req ID: DC-2026-01
Senior Data Analyst
Company: Duplicate Check Corp
Location:
Austin, TX
Description
Build reporting with SQL and Python for the operations team.`;

  await textarea.fill(posting);
  await textarea.press("Enter");
  await expect(page.getByText("Saved to Active").first()).toBeVisible();

  await textarea.fill(posting);
  await textarea.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Possible duplicate" })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Possible duplicate" })).toHaveCount(0);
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

test("a resume version is recorded, stays after rejection and is summarised", async ({
  page
}) => {
  await page.goto("/");
  await page
    .getByPlaceholder("Paste job text. Enter to review, Shift+Enter for a new line.")
    .fill("Reporting role, see posting");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Review before saving" });
  await dialog.getByRole("textbox", { name: "Role Title" }).fill("Insights Analyst");
  await dialog.getByRole("textbox", { name: "Company" }).fill("Maple Example Works");
  await dialog.getByRole("textbox", { name: "Location" }).fill("Remote");
  await dialog.getByRole("textbox", { name: "Job Description" }).fill(
    "Build weekly reporting in SQL for the operations team and present findings to managers."
  );
  await dialog.getByLabel("Resume version").selectOption("DA");
  await dialog.getByRole("button", { name: "Save to Active" }).click();
  await expect(page.getByText("Saved to Active").first()).toBeVisible();

  await page.goto("/active?q=Maple+Example");
  await expect(page.getByText("Resume: DA")).toBeVisible();
  await page.getByRole("link", { name: "Insights Analyst", exact: true }).click();
  await expect(page.getByLabel("Resume version")).toHaveValue("DA");
  await page.getByLabel("Resume version").selectOption("DE/BI");
  await expect(page.getByText("Resume version updated").first()).toBeVisible();
  await page.getByLabel("Stage", { exact: true }).selectOption("screening_oa");
  await expect(page.getByText("Stage updated").first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Resume version")).toHaveValue("DE/BI");

  await page.getByRole("button", { name: "Mark rejected" }).click();
  await page.getByRole("button", { name: "Click again to confirm" }).click();
  await page.waitForURL(/\/active(\?.*)?$/);
  await page.goto("/rejected?q=Maple+Example");
  await expect(page.getByText("Resume: DE/BI")).toBeVisible();

  await page.goto("/search-log");
  const summary = page.getByTestId("resume-version-summary");
  await expect(summary.getByRole("row", { name: "DE/BI 1 1 1" })).toBeVisible();
  await expect(summary.getByText(/^Not counted: \d+ applications without a version\.$/)).toBeVisible();
});

test("active records can be deleted from the detail page", async ({ page }) => {
  await page.goto("/active?cycle=older");
  await page.getByRole("link", { name: "Ops Research Scientist I", exact: true }).click();
  await page.getByRole("button", { name: "Delete record" }).click();
  await page.getByRole("button", { name: "Click again to delete permanently" }).click();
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

test("Email Match takes one role + company search per line", async ({ page }) => {
  await page.goto("/update-by-email");
  const input = page.getByLabel("Email text or job title and company");
  await input.fill("Senior Data Analyst Brightline Consumer Goods\nPastry Chef Le Bernardin");
  await input.press("Enter");

  const batch = page.getByTestId("email-batch");
  await expect(batch.getByText("Line 1")).toBeVisible();
  await expect(batch.getByText("Line 2")).toBeVisible();
  await expect(batch.getByText("No Active match.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Archive 1 selected to Rejected" })).toBeVisible();
});

test("an Active record can be marked rejected from its detail page", async ({ page }) => {
  await page.goto("/active?cycle=older");
  const link = page.getByRole("link", { name: "Data Analyst, Walmart Channel", exact: true });
  await link.click();
  await page.getByRole("button", { name: "Mark rejected" }).click();
  await page.getByRole("button", { name: "Click again to confirm" }).click();
  await page.waitForURL("**/active?cycle=older");
  await expect(link).toHaveCount(0);
  await page.goto("/rejected?q=Walmart+Channel");
  await expect(page.getByText("Data Analyst, Walmart Channel").first()).toBeVisible();
});
