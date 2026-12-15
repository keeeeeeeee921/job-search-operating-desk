"use client";

import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createJobFromText,
  saveReviewedJob,
  type CreateJobResult
} from "@/app/actions";
import { DuplicateModal } from "@/components/duplicate-modal";
import { JobTextInput } from "@/components/job-text-input";
import { ProcessingStatus } from "@/components/processing-status";
import { RecentItemsList } from "@/components/recent-items-list";
import { ReviewModal } from "@/components/review-modal";
import { Surface } from "@/components/ui/surface";
import { toJobListItem } from "@/lib/job-list";
import { useJobDeskStore } from "@/lib/store";
import type { DuplicateCandidate, JobDraft, JobListItem } from "@/lib/types";

export function HomeWorkspace({
  initialRecentItems
}: {
  initialRecentItems: JobListItem[];
}) {
  const router = useRouter();
  const pushToast = useJobDeskStore((state) => state.pushToast);

  const [textValue, setTextValue] = useState("");
  const [processingStatus, setProcessingStatus] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<JobDraft | null>(null);
  const [duplicateDraft, setDuplicateDraft] = useState<JobDraft | null>(null);
  const [recentItems, setRecentItems] = useState(initialRecentItems);
  const [duplicateCandidates, setDuplicateCandidates] = useState<
    DuplicateCandidate[]
  >([]);

  const handleServerResult = (result: CreateJobResult) => {
    if (result.status === "blocked") {
      pushToast(result.message, "error");
      setProcessingStatus(null);
      return;
    }

    if (result.status === "review") {
      setReviewDraft(result.draft);
      pushToast("Review needed", "warning");
      setProcessingStatus(null);
      return;
    }

    if (result.status === "duplicate") {
      setDuplicateDraft(result.draft);
      setDuplicateCandidates(result.candidates);
      pushToast("Possible duplicate", "warning");
      setProcessingStatus(null);
      return;
    }

    setRecentItems((current) =>
      [toJobListItem(result.record), ...current.filter((item) => item.id !== result.record.id)].slice(0, 4)
    );
    pushToast("Saved to Active", "success");
    setProcessingStatus(null);
    setTextValue("");
    setReviewDraft(null);
    setDuplicateDraft(null);
    setDuplicateCandidates([]);
    router.refresh();
  };

  async function showProcessingStages(stages: string[], delayMs = 120) {
    for (const stage of stages) {
      setProcessingStatus(stage);
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, delayMs);
      });
    }
  }

  const handleProcess = async () => {
    if (!textValue.trim()) {
      return;
    }

    await showProcessingStages([
      "Processing...",
      "Parsing pasted job text...",
      "Preparing job record...",
      "Checking duplicates..."
    ]);
    handleServerResult(await createJobFromText(textValue));
  };

  return (
    <>
      <div className="space-y-6 xl:space-y-5">
        <div className="flex flex-col gap-4 px-1 pb-1 sm:flex-row sm:items-center sm:justify-between xl:gap-3">
          <div>
            <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-foreground lg:text-5xl xl:text-[2.625rem] xl:leading-[1.08]">
              Keep the working set honest.
            </h1>
          </div>
          <div className="flex justify-center sm:shrink-0 sm:justify-start">
            <Image
              alt="Animated line drawing of a small office character sitting among papers."
              className="h-auto w-24 object-contain sm:w-28 xl:w-24"
              height={128}
              src="/pool-honest-bear.gif"
              unoptimized
              width={128}
            />
          </div>
        </div>

        <Surface className="p-5 sm:p-6 xl:p-5" elevated>
          <h2 className="text-xl font-semibold text-foreground">Add a job</h2>
          <div className="mt-6 xl:mt-5">
            <JobTextInput
              onChange={setTextValue}
              onSubmit={handleProcess}
              value={textValue}
            />
            <ProcessingStatus status={processingStatus} />
          </div>
        </Surface>
        <RecentItemsList records={recentItems} />
      </div>

      <ReviewModal
        draft={reviewDraft}
        onCancel={() => {
          setReviewDraft(null);
          setProcessingStatus(null);
        }}
        onOpenChange={(open) => {
          if (!open) {
            setReviewDraft(null);
          }
        }}
        onSave={(draft) => {
          setReviewDraft(null);
          void saveReviewedJob(draft).then(handleServerResult);
        }}
        open={Boolean(reviewDraft)}
      />
      <DuplicateModal
        candidates={duplicateCandidates}
        onCancel={() => {
          setDuplicateDraft(null);
          setDuplicateCandidates([]);
        }}
        onContinue={() => {
          if (duplicateDraft) {
            void saveReviewedJob(duplicateDraft, true).then(handleServerResult);
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setDuplicateDraft(null);
            setDuplicateCandidates([]);
          }
        }}
        open={duplicateCandidates.length > 0}
      />
    </>
  );
}
