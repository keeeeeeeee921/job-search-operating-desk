"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { jobStageLabels } from "@/lib/job-stage";
import type { DuplicateCandidate, JobRecord } from "@/lib/types";
import { formatDate, truncate } from "@/lib/utils";

function describeExistingRecord(record: JobRecord) {
  const where = record.pool === "rejected" ? "Rejected" : "Active";
  const stage = jobStageLabels[record.stage];
  return stage && stage !== where ? `${where} · ${stage}` : where;
}

interface DuplicateModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: DuplicateCandidate[];
  onContinue: () => void;
  onCancel: () => void;
}

export function DuplicateModal({
  open,
  onOpenChange,
  candidates,
  onContinue,
  onCancel
}: DuplicateModalProps) {
  return (
    <Dialog
      className="overflow-hidden"
      description="This looks similar to a record you already saved, in Active or Rejected. Take a quick look before saving another one."
      onOpenChange={onOpenChange}
      open={open}
      title="Possible duplicate"
    >
      <div className="max-h-[56vh] space-y-3 overflow-y-auto pr-1">
        {candidates.map((candidate) => (
          <div
            className="rounded-[24px] border border-border bg-surface px-4 py-4"
            key={candidate.record.id}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {candidate.record.roleTitle}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {candidate.record.company} · {candidate.record.location}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <span
                  className={
                    candidate.record.pool === "rejected"
                      ? "inline-flex rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700"
                      : "inline-flex rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground"
                  }
                >
                  {describeExistingRecord(candidate.record)}
                </span>
                <p className="mt-1 text-xs text-muted-foreground">
                  Saved {formatDate(candidate.record.timestamp)}
                </p>
              </div>
            </div>
            {candidate.record.link ? (
              <a
                className="mt-3 inline-flex rounded-full border border-border px-3 py-1.5 text-sm font-semibold text-accent transition hover:bg-muted"
                href={candidate.record.link}
                rel="noreferrer"
                target="_blank"
              >
                Open existing posting
              </a>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">No link saved</p>
            )}
            <p className="mt-3 text-sm font-medium text-accent">
              {candidate.reasons.join(" · ")}
            </p>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              {truncate(candidate.record.jobDescription, 180)}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-5 flex justify-end gap-3 border-t border-border/80 bg-surface pt-4">
        <Button onClick={onCancel} tone="ghost">
          Cancel
        </Button>
        <Button onClick={onContinue}>Save anyway</Button>
      </div>
    </Dialog>
  );
}
