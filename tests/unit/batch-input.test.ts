import { describe, expect, it } from "vitest";
import {
  emailPreview,
  MAX_BATCH_EMAILS,
  splitJobLinks,
  splitRejectionEmails
} from "@/lib/batch-input";

describe("splitJobLinks", () => {
  it("returns one link for a single paste", () => {
    expect(splitJobLinks("https://example.com/jobs/1")).toEqual([
      "https://example.com/jobs/1"
    ]);
  });

  it("splits on newlines and spaces, keeps order, drops repeats and non-links", () => {
    expect(
      splitJobLinks(
        "https://a.com/1\n  https://b.com/2 notes https://a.com/1\nhttp://c.com/3"
      )
    ).toEqual(["https://a.com/1", "https://b.com/2", "http://c.com/3"]);
  });

  it("splits links that a one-line input ran together", () => {
    expect(splitJobLinks("https://a.com/1https://b.com/2,")).toEqual([
      "https://a.com/1",
      "https://b.com/2"
    ]);
  });

  it("returns nothing for plain text", () => {
    expect(splitJobLinks("Data Analyst at Acme")).toEqual([]);
  });
});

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
