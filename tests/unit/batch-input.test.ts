import { describe, expect, it } from "vitest";
import {
  emailPreview,
  MAX_BATCH_EMAILS,
  splitMatchInputs,
  splitRejectionEmails
} from "@/lib/batch-input";

describe("splitRejectionEmails", () => {
  it("keeps a single email whole", () => {
    expect(splitRejectionEmails("Hello,\n\nThanks for applying.\n- Team")).toHaveLength(1);
  });

  it("splits on --- and === separator lines", () => {
    const parts = splitRejectionEmails("Email one\n---\nEmail two\n\n=====\nEmail three\n---\n");
    expect(parts).toEqual(["Email one", "Email two", "Email three"]);
  });

  it("does not split on dashes inside a line", () => {
    expect(splitRejectionEmails("Analyst --- Acme\nmore text")).toHaveLength(1);
  });

  it("caps the batch", () => {
    const text = Array.from({ length: 30 }, (_, index) => `Email ${index}`).join("\n---\n");
    expect(splitRejectionEmails(text)).toHaveLength(MAX_BATCH_EMAILS);
  });
});

describe("emailPreview", () => {
  it("uses the first non-empty line and shortens long ones", () => {
    expect(emailPreview("\n\n  Subject: Your application  \nbody")).toBe(
      "Subject: Your application"
    );
    expect(emailPreview("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("splitMatchInputs", () => {
  it("splits short role + company lines into one search each", () => {
    expect(
      splitMatchInputs("Data Analyst II Walmart\n\nBusiness Analyst Amazon\nAnalyst Petco")
    ).toEqual(["Data Analyst II Walmart", "Business Analyst Amazon", "Analyst Petco"]);
  });

  it("keeps a role and a one-word company on two lines as one search", () => {
    expect(splitMatchInputs("Data Analyst\nAmazon")).toEqual(["Data Analyst\nAmazon"]);
  });

  it("keeps a pasted email whole", () => {
    const email = "Hi Ke,\nThank you for applying to Data Analyst.\nBest,\nAcme Recruiting";
    expect(splitMatchInputs(email)).toEqual([email]);
  });

  it("still splits emails on --- lines", () => {
    expect(splitMatchInputs("Email one\n---\nEmail two")).toEqual(["Email one", "Email two"]);
  });
});
