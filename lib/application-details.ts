import type { ApplicationChannel } from "@/lib/types";

/**
 * Reads the stored channel column. The channel and posting date fields were
 * removed from the app on 2026-11-28; their database columns stay so nothing
 * stored is lost, but nothing writes or shows them any more. The third column
 * removed then, resume_file, now holds the resume version
 * (lib/resume-version.ts).
 */
export const applicationChannels: ApplicationChannel[] = [
  "jobright",
  "company_site",
  "linkedin",
  "referral",
  "other"
];

const channelSet = new Set<string>(applicationChannels);

export function isApplicationChannel(value: unknown): value is ApplicationChannel {
  return typeof value === "string" && channelSet.has(value);
}

export function normalizeApplicationChannel(value: unknown): ApplicationChannel | null {
  return isApplicationChannel(value) ? value : null;
}
