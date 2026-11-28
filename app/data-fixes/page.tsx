import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { planDataFixes, type IdentityField } from "@/lib/data-fixes";
import { getIdentityRecords } from "@/lib/db/repository";
import { formatDate } from "@/lib/utils";
import { applyDataFixes } from "./actions";

export const dynamic = "force-dynamic";

const fieldLabels: Record<IdentityField, string> = {
  company: "Company",
  roleTitle: "Role",
  location: "Location"
};

function readParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function DataFixesPage({
  searchParams
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const applied = readParam(params.applied);
  const error = readParam(params.error);
  const plan = planDataFixes(await getIdentityRecords());

  return (
    <AppShell currentPath="/data-fixes">
      <div className="space-y-6">
        <div className="space-y-2 px-1">
          <h1 className="text-4xl font-semibold tracking-tight text-foreground">Data fixes</h1>
          <p className="text-sm text-muted-foreground">
            Maintenance page, not in the main navigation. New records are cleaned when they
            are saved; this lists noise left in older records ({plan.scanned} scanned). The
            one-time bulk cleanup is <code>pnpm repair:extraction-noise</code>. Company{" "}
            {plan.changesByField.company} · Role {plan.changesByField.roleTitle} · Location{" "}
            {plan.changesByField.location}.
          </p>
          {applied ? (
            <p className="text-sm font-medium text-accent" role="status">
              Applied fixes to {applied} record(s).
            </p>
          ) : null}
          {error ? (
            <p className="text-sm font-medium text-rose-700" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <Surface className="px-5 py-5">
          <h2 className="text-lg font-semibold text-foreground">
            Suggested fixes ({plan.fixes.length})
          </h2>
          {plan.fixes.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Nothing to fix.</p>
          ) : (
            <form action={applyDataFixes} className="mt-4 space-y-3">
              <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                {plan.fixes.map((fix) => (
                  <label
                    className="flex gap-3 rounded-2xl border border-border px-4 py-3 text-sm"
                    data-testid="data-fix-row"
                    key={fix.record.id}
                  >
                    <input
                      className="mt-1"
                      defaultChecked
                      name="id"
                      type="checkbox"
                      value={fix.record.id}
                    />
                    <span className="min-w-0 space-y-1">
                      <span className="block text-xs text-muted-foreground">
                        {fix.record.pool === "rejected" ? "Rejected" : "Active"} · Saved{" "}
                        {formatDate(fix.record.timestamp)}
                      </span>
                      {fix.changes.map((change) => (
                        <span className="block break-words" key={change.field}>
                          <span className="font-semibold">{fieldLabels[change.field]}:</span>{" "}
                          <span className="text-muted-foreground line-through">{change.before}</span>{" "}
                          → <span className="text-foreground">{change.after || "(empty)"}</span>
                        </span>
                      ))}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end">
                <Button type="submit">Apply ticked fixes</Button>
              </div>
            </form>
          )}
        </Surface>

        <Surface className="px-5 py-5">
          <h2 className="text-lg font-semibold text-foreground">
            Needs a manual look ({plan.manualChecks.length})
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            These look wrong but cannot be fixed automatically. Active records open their
            detail page.
          </p>
          <ul className="mt-4 max-h-[50vh] space-y-2 overflow-y-auto pr-1 text-sm">
            {plan.manualChecks.map((check) => (
              <li className="rounded-2xl border border-border px-4 py-3" key={check.record.id}>
                <span className="block text-xs text-muted-foreground">
                  {check.reason} · {check.record.pool === "rejected" ? "Rejected" : "Active"} ·{" "}
                  {formatDate(check.record.timestamp)}
                </span>
                {check.record.pool === "active" ? (
                  <Link
                    className="font-semibold text-accent hover:underline"
                    href={`/active/${check.record.id}`}
                  >
                    {check.record.roleTitle} · {check.record.company}
                  </Link>
                ) : (
                  <span className="font-semibold">
                    {check.record.roleTitle} · {check.record.company}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Surface>
      </div>
    </AppShell>
  );
}
