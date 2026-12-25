import { Surface } from "@/components/ui/surface";
import type { ResumeVersionStats } from "@/lib/types";

export function ResumeVersionSummary({ stats }: { stats: ResumeVersionStats }) {
  const headingClassName = "py-2 pl-4 text-right font-medium";
  const cellClassName = "py-2 pl-4 text-right tabular-nums text-foreground";

  return (
    <Surface className="p-5 lg:p-6" data-testid="resume-version-summary">
      <h2 className="text-xl font-semibold text-foreground">Resume versions</h2>
      {stats.versions.length > 0 ? (
        <table className="mt-3 w-full max-w-2xl text-sm">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="py-2 text-left font-medium" scope="col">Version</th>
              <th className={headingClassName} scope="col">Applied</th>
              <th className={headingClassName} scope="col">Reached Screening / OA</th>
              <th className={headingClassName} scope="col">Rejected</th>
            </tr>
          </thead>
          <tbody>
            {stats.versions.map((entry) => (
              <tr className="border-b border-border last:border-b-0" key={entry.version}>
                <th className="py-2 text-left font-medium text-foreground" scope="row">
                  {entry.version}
                </th>
                <td className={cellClassName}>{entry.applied.toLocaleString("en-US")}</td>
                <td className={cellClassName}>{entry.screening.toLocaleString("en-US")}</td>
                <td className={cellClassName}>{entry.rejected.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          No application has a resume version yet.
        </p>
      )}
      {stats.unrecorded > 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Not counted: {stats.unrecorded.toLocaleString("en-US")}{" "}
          {stats.unrecorded === 1 ? "application" : "applications"} without a version.
        </p>
      ) : null}
    </Surface>
  );
}
