import type { ReactNode } from "react";
import { SearchLogSankey } from "@/components/search-log-sankey";
import { Surface } from "@/components/ui/surface";
import { jobStageLabels } from "@/lib/job-stage";
import {
  formatSearchCyclePeriod,
  sortSearchCyclesByStart
} from "@/lib/search-cycle";
import { buildSearchLogFlow } from "@/lib/search-log-flow";
import type {
  InterviewedCompany,
  SearchLogBreakdownRow,
  SearchLogBreakdowns,
  SearchCycle,
  SearchLogAnalytics
} from "@/lib/types";

function cycleSlug(label: string) {
  return label.replace(/\s+/g, "-").toLowerCase();
}

function hasStory(cycle: SearchCycle) {
  return Boolean(cycle.title.trim() || cycle.note.trim() || cycle.goals.length > 0);
}

function InterviewedCompanies({ companies }: { companies: InterviewedCompany[] }) {
  if (companies.length === 0) {
    return (
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        No application in this cycle has reached Screening / OA yet. Set a stage
        on an Active record and it shows up here.
      </p>
    );
  }

  return (
    <ul className="mt-4 grid gap-x-6 gap-y-2 text-sm leading-6 text-muted-foreground sm:grid-cols-2 lg:grid-cols-3">
      {companies.map((entry) => (
        <li key={entry.company}>
          <span className="text-foreground">{entry.company}</span>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, furthest stage </span>
          {jobStageLabels[entry.stage]}
        </li>
      ))}
    </ul>
  );
}

function formatRate(row: SearchLogBreakdownRow) {
  return row.applied > 0 ? `${((row.screened / row.applied) * 100).toFixed(1)}%` : "–";
}

function BreakdownTable({ title, rows }: { title: string; rows: SearchLogBreakdownRow[] }) {
  return (
    <div className="min-w-0">
      <h4 className="text-sm font-semibold text-foreground">{title}</h4>
      <table className="mt-2 w-full text-sm tabular-nums">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 pr-3 font-medium" scope="col">Group</th>
            <th className="py-1 pr-3 text-right font-medium" scope="col">Applied</th>
            <th className="py-1 pr-3 text-right font-medium" scope="col">Screening+</th>
            <th className="py-1 text-right font-medium" scope="col">Rate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-t border-border" key={row.key}>
              <th className="py-1.5 pr-3 text-left font-normal text-foreground" scope="row">
                {row.label}
              </th>
              <td className="py-1.5 pr-3 text-right">{row.applied.toLocaleString("en-US")}</td>
              <td className="py-1.5 pr-3 text-right">{row.screened.toLocaleString("en-US")}</td>
              <td className="py-1.5 text-right">{formatRate(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Applied vs. reached-Screening counts by where postings were found, whether
 * a tailored resume went out and days from posting to applying. These show
 * which groups did better together; they do not show why.
 */
export function SearchLogBreakdownTables({
  label,
  breakdowns
}: {
  label: string;
  breakdowns: SearchLogBreakdowns;
}) {
  return (
    <details className="mt-4 rounded-2xl border border-border px-4 py-3" data-testid={`search-log-breakdowns-${cycleSlug(label)}`}>
      <summary className="cursor-pointer text-sm font-semibold text-foreground">
        Breakdown by channel, resume and days to apply
      </summary>
      <div className="mt-3 grid gap-6 lg:grid-cols-3">
        <BreakdownTable rows={breakdowns.byChannel} title="Found on" />
        <BreakdownTable rows={breakdowns.byResume} title="Resume" />
        <BreakdownTable rows={breakdowns.byDaysToApply} title="Days from posting to applying" />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Groups that did better together, not proof that one caused the other. Records saved
        before these fields existed count as not recorded.
      </p>
    </details>
  );
}

export function SearchCycleStory({
  cycle,
  interviewedCompanies,
  actions
}: {
  cycle: SearchCycle;
  interviewedCompanies: InterviewedCompany[];
  /** Edit controls rendered beside the heading (none for read-only views). */
  actions?: ReactNode;
}) {
  const headingId = `search-log-story-${cycleSlug(cycle.label)}`;
  const period = formatSearchCyclePeriod(cycle);
  const saved = hasStory(cycle);

  // Not a landmark region: the Sankey rows above already own the
  // "<label>" region names, and tests address stories by test id.
  return (
    <Surface className="p-5 lg:p-6" data-testid={`search-cycle-story-${cycleSlug(cycle.label)}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            className="max-w-3xl text-2xl font-semibold text-foreground"
            id={headingId}
          >
            {cycle.title.trim() ? `${cycle.label}: ${cycle.title.trim()}` : cycle.label}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">{period}</p>
          {actions}
        </div>
      </div>

      {saved ? (
        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div>
            <p className="text-sm font-semibold text-foreground">Main goals</p>
            {cycle.goals.length > 0 ? (
              <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-foreground marker:text-accent">
                {cycle.goals.map((goal) => (
                  <li key={goal}>{goal}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                No goals written down.
              </p>
            )}
          </div>

          <div>
            <p className="text-sm font-semibold text-foreground">Approach</p>
            <p className="mt-3 max-w-2xl whitespace-pre-line text-sm leading-6 text-muted-foreground">
              {cycle.note.trim() || "No approach written down."}
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-6 rounded-2xl border border-dashed border-border px-5 py-6">
          <p className="text-base font-semibold text-foreground">
            No story written for {cycle.label} yet
          </p>
        </div>
      )}

      <div className="mt-6 border-t border-border pt-5">
        <p className="text-sm font-semibold text-foreground">
          Companies I interviewed with
        </p>
        <InterviewedCompanies companies={interviewedCompanies} />
      </div>
    </Surface>
  );
}

export function SearchLogPage({
  analytics,
  cycles,
  storyActions,
  headerActions
}: {
  analytics: SearchLogAnalytics;
  cycles: SearchCycle[];
  /** Per-cycle edit controls; omitted for read-only renders. */
  storyActions?: (cycle: SearchCycle) => ReactNode;
  /** Controls above the saved stories, e.g. "Start a new search cycle". */
  headerActions?: ReactNode;
}) {
  const flows = analytics.cycles.map((cycle) => ({
    cycle,
    flow: buildSearchLogFlow(cycle)
  }));
  const periodByLabel = new Map(
    cycles.map((cycle) => [cycle.label, formatSearchCyclePeriod(cycle)])
  );
  const interviewedByLabel = new Map(
    analytics.cycles.map((cycle) => [cycle.label, cycle.interviewedCompanies])
  );
  const stories = sortSearchCyclesByStart(cycles);

  return (
    <div className="space-y-8">
      <div className="px-1">
        <h1 className="text-4xl font-semibold tracking-tight text-foreground">
          Search Log
        </h1>
      </div>

      <Surface className="p-5 lg:p-6">
        <h2 className="text-2xl font-semibold text-foreground">
          Application flow by search cycle
        </h2>

        {flows.length > 0 ? (
          <div className="mt-2 divide-y divide-border">
            {flows.map(({ cycle, flow }) => (
              <section
                aria-labelledby={`search-log-row-${cycleSlug(cycle.label)}`}
                className="py-6"
                key={cycle.label}
              >
                <SearchLogSankey
                  flow={flow}
                  heading={
                    <div>
                      <h3
                        className="text-lg font-semibold text-foreground"
                        id={`search-log-row-${cycleSlug(cycle.label)}`}
                      >
                        {cycle.label}
                      </h3>
                      <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                        {periodByLabel.get(cycle.label) ?? "Period not saved"} ·{" "}
                        {cycle.total.toLocaleString("en-US")} applications ·{" "}
                        {flow.counts.screening.toLocaleString("en-US")} reached Screening
                        / OA
                      </p>
                    </div>
                  }
                />
                {cycle.breakdowns ? (
                  <SearchLogBreakdownTables breakdowns={cycle.breakdowns} label={cycle.label} />
                ) : null}
              </section>
            ))}
          </div>
        ) : (
          <div className="px-6 py-12 text-center">
            <p className="text-base font-semibold text-foreground">No flow data yet</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Save records with a search cycle label to populate this chart.
            </p>
          </div>
        )}
      </Surface>

      {headerActions ? (
        <div className="flex justify-end px-1">
          {headerActions}
        </div>
      ) : null}

      {stories.map((cycle) => (
        <SearchCycleStory
          actions={storyActions?.(cycle)}
          cycle={cycle}
          interviewedCompanies={interviewedByLabel.get(cycle.label) ?? []}
          key={cycle.id}
        />
      ))}
    </div>
  );
}
