import { getJobsPage, searchAllRecords, searchJobsPage } from "@/lib/db/repository";
import { AppShell } from "@/components/app-shell";
import { buildListHref, ListPageView, type OtherMatchLink } from "@/components/list-page-view";
import { normalizePageNumber } from "@/lib/job-list";

function readStringParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function RejectedPage({
  searchParams
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const query = readStringParam(params.q).trim();
  const page = normalizePageNumber(Number(readStringParam(params.page)));
  const [rejectedJobs, allMatches] = await Promise.all([
    query
      ? searchJobsPage({ pool: "rejected", query, page })
      : getJobsPage({ pool: "rejected", page }),
    query ? searchAllRecords({ query, limit: 1 }) : Promise.resolve(null)
  ]);
  const otherMatches: OtherMatchLink[] = allMatches
    ? [
        {
          label: "Active",
          count: allMatches.counts.active_current,
          href: buildListHref("/active", { query })
        },
        {
          label: "Active, older cycles",
          count: allMatches.counts.active_older,
          href: buildListHref("/active", { query, olderCycles: true })
        }
      ]
    : [];

  return (
    <AppShell currentPath="/rejected">
      <ListPageView
        basePath="/rejected"
        otherMatches={otherMatches}
        pageData={rejectedJobs}
        query={query}
        searchable
        searchPlaceholder="Search Rejected by company or role"
        title="Rejected"
      />
    </AppShell>
  );
}
