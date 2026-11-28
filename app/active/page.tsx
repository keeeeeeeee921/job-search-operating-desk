import {
  getActiveJobCount,
  getJobsPage,
  getSearchCycles,
  searchActiveJobsPage,
  searchAllRecords
} from "@/lib/db/repository";
import { AppShell } from "@/components/app-shell";
import {
  ListPageView,
  OLDER_CYCLES_PARAM,
  OLDER_CYCLES_VALUE,
  buildListHref,
  type OtherMatchLink,
  type SearchCycleView
} from "@/components/list-page-view";
import { normalizePageNumber } from "@/lib/job-list";
import { runStaleArchiveSweepIfDue } from "@/lib/server/stale-archive-sweep";
import { getCurrentSearchCycleLabel } from "@/lib/search-cycle";

function readStringParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function ActivePage({
  searchParams
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const query = readStringParam(params.q).trim();
  const page = normalizePageNumber(Number(readStringParam(params.page)));
  const searchCycle =
    readStringParam(params[OLDER_CYCLES_PARAM]) === OLDER_CYCLES_VALUE
      ? "older"
      : "current";

  await runStaleArchiveSweepIfDue();

  const [activeJobs, currentCount, olderCount, cycles, allMatches] = await Promise.all([
    query
      ? searchActiveJobsPage({ query, page, searchCycle })
      : getJobsPage({ pool: "active", page, searchCycle }),
    getActiveJobCount("current"),
    getActiveJobCount("older"),
    getSearchCycles(),
    query ? searchAllRecords({ query, limit: 1 }) : Promise.resolve(null)
  ]);

  const currentLabel = getCurrentSearchCycleLabel(cycles);
  const otherMatches: OtherMatchLink[] = allMatches
    ? [
        searchCycle === "older"
          ? {
              label: currentLabel,
              count: allMatches.counts.active_current,
              href: buildListHref("/active", { query })
            }
          : {
              label: "Older cycles",
              count: allMatches.counts.active_older,
              href: buildListHref("/active", { query, olderCycles: true })
            },
        {
          label: "Rejected",
          count: allMatches.counts.rejected,
          href: buildListHref("/rejected", { query })
        }
      ]
    : [];

  const cycleView: SearchCycleView = {
    mode: searchCycle,
    currentLabel,
    currentCount,
    olderCount
  };

  return (
    <AppShell currentPath="/active">
      <ListPageView
        basePath="/active"
        cycleView={cycleView}
        detailBasePath="/active"
        otherMatches={otherMatches}
        pageData={activeJobs}
        query={query}
        searchable
        title="Active"
      />
    </AppShell>
  );
}
