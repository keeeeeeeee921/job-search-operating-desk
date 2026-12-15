import { getRecentActiveJobs } from "@/lib/db/repository";
import { AppShell } from "@/components/app-shell";
import { HomeWorkspace } from "@/components/home-workspace";
import { runStaleArchiveSweepIfDue } from "@/lib/server/stale-archive-sweep";

export default async function HomePage() {
  await runStaleArchiveSweepIfDue();

  const recentItems = await getRecentActiveJobs(4, "current");

  return (
    <AppShell currentPath="/">
      <HomeWorkspace initialRecentItems={recentItems} />
    </AppShell>
  );
}
