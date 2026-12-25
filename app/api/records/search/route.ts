import { NextResponse } from "next/server";
import { searchAllRecords } from "@/lib/db/repository";

/** Most queries one request may carry; a scan round checks a few dozen companies. */
const MAX_QUERIES_PER_REQUEST = 60;

/**
 * Read-only lookup across every record (Active in all cycles and Rejected),
 * for checking whether a company or role was already applied to.
 *
 *   GET /api/records/search?q=Amazon&q=Target&limit=10
 *
 * Each `q` is matched the same way as the search box on the list pages
 * (company, role and location). The middleware's access-token cookie guards
 * this route like every other page, so call it from a signed-in tab.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const queries = [
    ...new Set(
      url.searchParams
        .getAll("q")
        .map((value) => value.trim())
        .filter(Boolean)
    )
  ];

  if (queries.length === 0) {
    return NextResponse.json({ error: "Add at least one q parameter." }, { status: 400 });
  }

  if (queries.length > MAX_QUERIES_PER_REQUEST) {
    return NextResponse.json(
      { error: `At most ${MAX_QUERIES_PER_REQUEST} q parameters per request.` },
      { status: 400 }
    );
  }

  const limitParam = Number(url.searchParams.get("limit") ?? "");
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 10;

  const results = await Promise.all(
    queries.map((query) => searchAllRecords({ query, limit }))
  );

  return NextResponse.json(
    {
      results: results.map((result) => ({
        query: result.query,
        counts: result.counts,
        records: result.records.map((record) => ({
          id: record.id,
          pool: record.pool,
          scope: record.scope,
          stage: record.stage,
          resumeVersion: record.resumeVersion ?? null,
          roleTitle: record.roleTitle,
          company: record.company,
          location: record.location,
          link: record.link,
          savedAt: record.timestamp
        }))
      }))
    },
    { headers: { "cache-control": "no-store" } }
  );
}
