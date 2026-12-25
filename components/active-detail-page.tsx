"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  archiveJobToRejected,
  updateActiveJobResumeVersion,
  updateActiveJobStage
} from "@/app/actions";
import { AppShell } from "@/components/app-shell";
import { JobDetailPanel } from "@/components/job-detail-panel";
import { Surface } from "@/components/ui/surface";
import { useJobDeskStore } from "@/lib/store";
import type { JobRecord, JobStage } from "@/lib/types";

export function ActiveDetailPageClient({
  record,
  backHref = "/active"
}: {
  record: JobRecord | null;
  backHref?: string;
}) {
  const pushToast = useJobDeskStore((state) => state.pushToast);
  const router = useRouter();
  const [currentRecord, setCurrentRecord] = useState(record);

  return (
    <AppShell currentPath="/active">
      {currentRecord ? (
        <JobDetailPanel
          backHref={backHref}
          onDelete={async () => {
            const response = await fetch(`/api/jobs/${currentRecord.id}`, {
              method: "DELETE"
            });

            if (!response.ok) {
              pushToast("Couldn't delete record", "error");
              return;
            }

            pushToast("Record deleted", "success");
            setCurrentRecord(null);
            router.push(backHref);
            router.refresh();
          }}
          onMarkRejected={async () => {
            try {
              const result = await archiveJobToRejected(currentRecord.id);
              if (!result.ok) {
                pushToast(result.error, "error");
                return;
              }
            } catch {
              pushToast("Couldn't move record to Rejected", "error");
              return;
            }

            pushToast("Moved to Rejected", "success");
            setCurrentRecord(null);
            router.push(backHref);
            router.refresh();
          }}
          onSaveComments={async (comments) => {
            if (comments === currentRecord.comments) {
              return;
            }

            const response = await fetch(`/api/jobs/${currentRecord.id}/comments`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify({ comments }),
              keepalive: true
            });

            if (!response.ok) {
              pushToast("Couldn't save comments", "error");
              return;
            }

            setCurrentRecord((current) => current && { ...current, comments });
            pushToast("Comments saved", "success");
          }}
          onSaveResumeVersion={async (version) => {
            // Show the pick right away; put the old one back if saving fails.
            const previous = currentRecord.resumeFile;
            const show = (resumeFile: string | undefined) =>
              setCurrentRecord((current) => current && { ...current, resumeFile });
            show(version ?? "");

            try {
              const result = await updateActiveJobResumeVersion(currentRecord.id, version);
              if (!result.ok) {
                show(previous);
                pushToast(result.error, "error");
                return;
              }

              pushToast("Resume version updated", "success");
            } catch {
              show(previous);
              pushToast("Couldn't update resume version", "error");
            }
          }}
          onSaveStage={async (stage: JobStage) => {
            if (stage === currentRecord.stage) {
              return;
            }

            try {
              const result = await updateActiveJobStage(currentRecord.id, stage);
              if (!result.ok) {
                pushToast(result.error, "error");
                return;
              }

              setCurrentRecord((current) => current && { ...current, stage });
              pushToast("Stage updated", "success");
            } catch {
              pushToast("Couldn't update stage", "error");
            }
          }}
          record={currentRecord}
        />
      ) : (
        <Surface className="p-8 text-center">
          <p className="text-xl font-semibold text-foreground">
            Active record not found
          </p>
          <p className="mt-3 text-sm text-muted-foreground">
            It may have been archived or deleted.
          </p>
          <div className="mt-5">
            <Link
              className="inline-flex items-center justify-center rounded-2xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground transition hover:border-accent/20 hover:bg-white"
              href="/active"
            >
              Back to Active
            </Link>
          </div>
        </Surface>
      )}
    </AppShell>
  );
}
