"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Surface } from "@/components/ui/surface";
import {
  applicationChannelLabels,
  applicationChannels,
  daysToApply
} from "@/lib/application-details";
import type { ApplicationChannel, JobRecord } from "@/lib/types";

export type ApplicationDetailsValues = {
  channel: ApplicationChannel | null;
  resumeFile: string;
  postedDate: string | null;
};

/**
 * Where the posting was found, the tailored resume sent and the posting's
 * real publish date. The Search Log groups each cycle by these.
 */
export function ApplicationDetailsForm({
  record,
  disabled,
  onSave
}: {
  record: JobRecord;
  disabled?: boolean;
  onSave: (values: ApplicationDetailsValues) => Promise<void>;
}) {
  const [channel, setChannel] = useState<string>(record.channel ?? "");
  const [resumeFile, setResumeFile] = useState(record.resumeFile ?? "");
  const [postedDate, setPostedDate] = useState(record.postedDate ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setChannel(record.channel ?? "");
    setResumeFile(record.resumeFile ?? "");
    setPostedDate(record.postedDate ?? "");
  }, [record.channel, record.resumeFile, record.postedDate]);

  const changed =
    channel !== (record.channel ?? "") ||
    resumeFile.trim() !== (record.resumeFile ?? "") ||
    postedDate !== (record.postedDate ?? "");
  const days = daysToApply({ postedDate: postedDate || null, timestamp: record.timestamp });

  return (
    <Surface className="p-5 sm:p-6" data-testid="application-details">
      <h2 className="text-xl font-semibold text-foreground">Application details</h2>
      <div className="mt-4 grid gap-4">
        <label className="grid gap-1.5 text-sm font-medium text-foreground">
          Found on
          <select
            className="rounded-2xl border border-border bg-surface px-4 py-2.5 text-sm text-foreground outline-none focus:border-accent focus:ring-4 focus:ring-accent/10 disabled:opacity-60"
            disabled={disabled}
            onChange={(event) => setChannel(event.target.value)}
            value={channel}
          >
            <option value="">Not recorded</option>
            {applicationChannels.map((option) => (
              <option key={option} value={option}>
                {applicationChannelLabels[option]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-foreground">
          Tailored resume file
          <Input
            disabled={disabled}
            onChange={(event) => setResumeFile(event.target.value)}
            placeholder="Empty means the generic resume"
            value={resumeFile}
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-foreground">
          Posting published on
          <Input
            disabled={disabled}
            onChange={(event) => setPostedDate(event.target.value)}
            type="date"
            value={postedDate}
          />
          <span className="text-xs font-normal text-muted-foreground">
            {days === null
              ? "The real date from the employer's site, not the job board's."
              : `Applied ${days} day(s) after it was published.`}
          </span>
        </label>
      </div>
      <div className="mt-4 flex justify-end">
        <Button
          disabled={disabled || saving || !changed}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave({
                channel: (channel || null) as ApplicationChannel | null,
                resumeFile: resumeFile.trim(),
                postedDate: postedDate || null
              });
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Saving..." : "Save details"}
        </Button>
      </div>
    </Surface>
  );
}
