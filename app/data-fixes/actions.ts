"use server";

import { redirect } from "next/navigation";
import { applyPlannedFix, planIdentityFix } from "@/lib/data-fixes";
import { getIdentityRecords, updateJobIdentityFields } from "@/lib/db/repository";
import { getWriteBlock } from "@/lib/server/auth";
import { revalidateAfterActiveRecordArchived } from "@/lib/server/revalidation";

/**
 * Applies the planned cleanup to the records ticked on /data-fixes. The new
 * values are planned again here from what is stored now, never taken from
 * the form, so a stale page cannot write an outdated value.
 */
export async function applyDataFixes(formData: FormData) {
  const blocked = await getWriteBlock();
  if (blocked) {
    redirect(`/data-fixes?error=${encodeURIComponent(blocked.message)}`);
  }

  const selected = new Set(
    formData
      .getAll("id")
      .map((value) => String(value))
      .filter(Boolean)
  );

  let applied = 0;
  if (selected.size > 0) {
    const records = await getIdentityRecords();
    for (const record of records) {
      if (!selected.has(record.id)) {
        continue;
      }

      const fix = planIdentityFix(record);
      if (!fix) {
        continue;
      }

      const next = applyPlannedFix(record, fix);
      await updateJobIdentityFields(record.id, {
        company: next.company,
        roleTitle: next.roleTitle,
        location: next.location
      });
      applied += 1;
    }
  }

  revalidateAfterActiveRecordArchived();
  redirect(`/data-fixes?applied=${applied}`);
}
