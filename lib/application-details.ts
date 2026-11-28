import type { ApplicationChannel, JobRecord } from "@/lib/types";

/**
 * Application details that the search log groups by: where the posting was
 * found, whether a tailored resume was sent, and how many days passed between
 * the posting's real publish date and the application.
 */

export const applicationChannels: ApplicationChannel[] = [
  "jobright",
  "company_site",
  "linkedin",
  "referral",
  "other"
];

export const applicationChannelLabels: Record<ApplicationChannel, string> = {
  jobright: "Jobright",
  company_site: "Company site",
  linkedin: "LinkedIn",
  referral: "Referral",
  other: "Other"
};

const channelSet = new Set<string>(applicationChannels);

export function isApplicationChannel(value: unknown): value is ApplicationChannel {
  return typeof value === "string" && channelSet.has(value);
}

export function normalizeApplicationChannel(value: unknown): ApplicationChannel | null {
  return isApplicationChannel(value) ? value : null;
}

/**
 * Best guess at save time from the saved link. A company careers link says
 * nothing about where the posting was found (Jobright and LinkedIn both lead
 * there), so only links on those two sites set a channel.
 */
export function inferApplicationChannel(link: string): ApplicationChannel | null {
  try {
    const host = new URL(link).hostname.toLowerCase();
    if (host === "jobright.ai" || host.endsWith(".jobright.ai")) {
      return "jobright";
    }
    if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
      return "linkedin";
    }
  } catch {
    // Not a URL (pasted text without a link).
  }

  return null;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function normalizePostedDate(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!DATE_KEY.test(trimmed)) {
    return null;
  }

  const parsed = new Date(`${trimmed}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed
    ? null
    : trimmed;
}

export function normalizeResumeFile(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 240) : "";
}

export type DaysToApplyBucket = "same_day" | "1_2" | "3_7" | "8_plus" | "unknown";

export const daysToApplyLabels: Record<DaysToApplyBucket, string> = {
  same_day: "Same day",
  "1_2": "1–2 days",
  "3_7": "3–7 days",
  "8_plus": "8+ days",
  unknown: "Posting date not set"
};

/** Whole days from the posting's publish date to the saved timestamp (UTC dates). */
export function daysToApply(record: Pick<JobRecord, "postedDate" | "timestamp">) {
  const posted = normalizePostedDate(record.postedDate);
  if (!posted) {
    return null;
  }

  const savedDay = new Date(record.timestamp).toISOString().slice(0, 10);
  const days = Math.round(
    (Date.parse(`${savedDay}T00:00:00Z`) - Date.parse(`${posted}T00:00:00Z`)) / 86_400_000
  );
  return days < 0 ? null : days;
}

export function daysToApplyBucket(days: number | null): DaysToApplyBucket {
  if (days === null) {
    return "unknown";
  }
  if (days === 0) {
    return "same_day";
  }
  if (days <= 2) {
    return "1_2";
  }
  if (days <= 7) {
    return "3_7";
  }
  return "8_plus";
}
