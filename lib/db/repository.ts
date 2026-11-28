import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql
} from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import migrationJournal from "@/drizzle/meta/_journal.json";
import { describeMigrationMismatch } from "@/lib/db/migration-check";
import {
  archiveLocalJob,
  archiveLocalStaleActiveJobs,
  deleteLocalJob,
  findLocalStaleActiveJobs,
  ensureLocalStoreReady,
  getAllLocalRecords,
  getLocalActiveJobById,
  getLocalActiveJobCount,
  getLocalDailyGoalsState,
  getLocalJobsByPool,
  getLocalJobsPage,
  getLocalRecentActiveJobs,
  getLocalSearchCycles,
  insertLocalJob,
  insertLocalJobsWithoutGoalEffects,
  insertLocalSearchCycle,
  repairLocalTodayConnectGoalBaseline,
  resetLocalStoreToSeedState,
  resetLocalStoreForTests,
  searchLocalJobsPage,
  seedLocalStoreIfNeeded,
  updateLocalComments,
  updateLocalDailyGoalState,
  updateLocalJobStage,
  updateLocalJobRecord,
  updateLocalSearchCycle
} from "@/lib/db/local-store";
import { DAILY_GOALS_DEFAULTS } from "@/lib/daily-goals-defaults";
import type { IdentityRecord } from "@/lib/data-fixes";
import {
  companySearchVariants,
  hasCompanyAliases,
  isSameCompany
} from "@/lib/company-identity";
import { DEMO_READ_ONLY_MESSAGE, isPublicDemoMode } from "@/lib/demo-mode";
import { normalizeJobStage } from "@/lib/job-stage";
import { normalizeApplicationChannel } from "@/lib/application-details";
import {
  getCurrentSearchCycle,
  getSearchCycleStartInstant,
  normalizeSearchCycleLabel,
  type SearchCycleBoundary,
  type SearchCycleScope
} from "@/lib/search-cycle";
import {
  buildPaginatedJobListResult,
  JOB_DESCRIPTION_PREVIEW_LENGTH,
  JOB_LIST_PAGE_SIZE,
  normalizePageNumber
} from "@/lib/job-list";
import { dailyGoalsTable, jobsTable, searchCyclesTable } from "@/lib/db/schema";
import { findEmailMatches } from "@/lib/emailMatching";
import {
  QUERY_CACHE_BUCKET_LIMITS,
  QUERY_CACHE_MAX_ENTRIES,
  QUERY_CACHE_TTL_MS
} from "@/lib/query-cache-config";
import { getDefaultSeedState } from "@/lib/seed";
import { buildSearchLogAnalyticsFromRows } from "@/lib/search-log-analytics";
import {
  AUTO_ARCHIVE_NOTE_PREFIX,
  getStaleActiveThreshold
} from "@/lib/stale-archive";
import {
  type DailyGoalsState,
  type EmailMatch,
  type GoalKey,
  type ApplicationChannel,
  type JobListItem,
  type JobPool,
  type JobRecord,
  type JobStage,
  type SearchCycle,
  type SearchCycleInput,
  type SearchCyclePatch,
  type PaginatedJobListResult,
  type SearchLogAnalytics
} from "@/lib/types";
import {
  getEasternDateKey,
  normalizeText,
  tokenOverlapScore,
  tokenize,
  uniqueValues
} from "@/lib/utils";

let initialized = false;
const RECENT_CACHE_MAX_ENTRIES = QUERY_CACHE_BUCKET_LIMITS.recent;
const COUNT_CACHE_MAX_ENTRIES = QUERY_CACHE_BUCKET_LIMITS.count;
const PAGE_CACHE_MAX_ENTRIES = QUERY_CACHE_BUCKET_LIMITS.page;

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const paginatedResultCache = new Map<
  string,
  CacheEntry<PaginatedJobListResult>
>();
const totalCountCache = new Map<string, CacheEntry<number>>();
const recentActiveCache = new Map<string, CacheEntry<JobListItem[]>>();
/**
 * search_cycles is tiny and read on almost every request (scope filters,
 * label resolution), so the whole table is cached for QUERY_CACHE_TTL_MS and
 * dropped by every write.
 */
let searchCyclesCache: CacheEntry<SearchCycle[]> | null = null;

function readCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string
): T | null {
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }

  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }

  return entry.value;
}

function writeCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  maxEntries = QUERY_CACHE_MAX_ENTRIES
) {
  if (maxEntries > 0 && cache.size >= maxEntries && !cache.has(key)) {
    for (const [entryKey, entryValue] of cache) {
      if (entryValue.expiresAt <= Date.now()) {
        cache.delete(entryKey);
      }
    }
  }

  while (maxEntries > 0 && cache.size >= maxEntries && !cache.has(key)) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) {
      break;
    }
    cache.delete(oldestKey);
  }

  cache.set(key, {
    value,
    expiresAt: Date.now() + QUERY_CACHE_TTL_MS
  });
}

async function getOrLoadCached<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  load: () => Promise<T>,
  maxEntries = QUERY_CACHE_MAX_ENTRIES
) {
  const cached = readCache(cache, key);
  if (cached !== null) {
    return cached;
  }

  const value = await load();
  writeCache(cache, key, value, maxEntries);
  return value;
}

function clearQueryCaches() {
  paginatedResultCache.clear();
  totalCountCache.clear();
  recentActiveCache.clear();
  searchCyclesCache = null;
}

function hasDatabaseUrl() {
  return Boolean(process.env.DATABASE_URL);
}

function shouldUseLocalFallback() {
  // The public demo always serves the seed set from the in-memory local
  // store, even when a DATABASE_URL is present in the environment.
  return isPublicDemoMode() || (!hasDatabaseUrl() && !process.env.VERCEL);
}

/**
 * Last line of defence for the public demo: the server actions and API
 * routes already refuse writes, but the repository must never mutate either.
 */
function assertWritable() {
  if (isPublicDemoMode()) {
    throw new Error(DEMO_READ_ONLY_MESSAGE);
  }
}

function shouldExplicitlySeedPostgres() {
  return process.env.JOB_DESK_ENABLE_SEED === "true";
}

function goalSeedForToday() {
  return {
    dateKey: getEasternDateKey(),
    applyCount: DAILY_GOALS_DEFAULTS.apply.count,
    applyAdjustment: DAILY_GOALS_DEFAULTS.apply.count,
    applyTarget: DAILY_GOALS_DEFAULTS.apply.target,
    connectCount: DAILY_GOALS_DEFAULTS.connect.count,
    connectTarget: DAILY_GOALS_DEFAULTS.connect.target,
    followCount: DAILY_GOALS_DEFAULTS.follow.count,
    followTarget: DAILY_GOALS_DEFAULTS.follow.target
  };
}

function mapJobRow(row: typeof jobsTable.$inferSelect): JobRecord {
  return {
    id: row.id,
    roleTitle: row.roleTitle,
    company: row.company,
    location: row.location,
    link: row.link,
    jobDescription: row.jobDescription,
    timestamp: row.timestamp.toISOString(),
    pool: row.pool as JobPool,
    stage: normalizeJobStage(row.stage, row.pool as JobPool),
    searchCycleLabel: row.searchCycleLabel,
    comments: row.comments,
    applyCountedDateKey: row.applyCountedDateKey,
    sourceType: row.sourceType as JobRecord["sourceType"],
    sourceConfidence: row.sourceConfidence as JobRecord["sourceConfidence"],
    extractionStatus: row.extractionStatus as JobRecord["extractionStatus"],
    channel: normalizeApplicationChannel(row.channel),
    resumeFile: row.resumeFile ?? "",
    postedDate: row.postedDate ?? null
  };
}

function mapSearchCycleRow(row: typeof searchCyclesTable.$inferSelect): SearchCycle {
  return {
    id: row.id,
    label: row.label,
    startDate: row.startDate,
    endDate: row.endDate ?? null,
    title: row.title,
    goals: Array.isArray(row.goals)
      ? row.goals.filter((goal): goal is string => typeof goal === "string")
      : [],
    note: row.note,
    imageSrc: row.imageSrc ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function buildSearchText(input: {
  company: string;
  roleTitle: string;
  location: string;
}) {
  return normalizeText(`${input.company} ${input.roleTitle} ${input.location}`);
}

function withAutoApplyMarker(
  record: JobRecord,
  cycles: readonly SearchCycleBoundary[]
) {
  const searchCycleLabel = normalizeSearchCycleLabel(
    record.searchCycleLabel,
    record.timestamp,
    cycles
  );

  if (record.pool !== "active") {
    return {
      ...record,
      stage: normalizeJobStage(record.stage, record.pool),
      searchCycleLabel,
      applyCountedDateKey: record.applyCountedDateKey ?? null
    };
  }

  return {
    ...record,
    stage: normalizeJobStage(record.stage, record.pool),
    searchCycleLabel,
    applyCountedDateKey: record.applyCountedDateKey ?? getEasternDateKey()
  };
}

function getJobListPreviewSelection() {
  return {
    id: jobsTable.id,
    roleTitle: jobsTable.roleTitle,
    company: jobsTable.company,
    location: jobsTable.location,
    link: jobsTable.link,
    timestamp: jobsTable.timestamp,
    stage: jobsTable.stage,
    sourceType: jobsTable.sourceType,
    sourceConfidence: jobsTable.sourceConfidence,
    extractionStatus: jobsTable.extractionStatus,
    jobDescriptionPreview: sql<string>`substring(${jobsTable.jobDescription} from 1 for ${JOB_DESCRIPTION_PREVIEW_LENGTH})`
  };
}

function mapJobListRow(row: {
  id: string;
  roleTitle: string;
  company: string;
  location: string;
  link: string;
  timestamp: Date;
  stage: string;
  sourceType: string;
  sourceConfidence: string;
  extractionStatus: string;
  jobDescriptionPreview: string;
}): JobListItem {
  return {
    id: row.id,
    roleTitle: row.roleTitle,
    company: row.company,
    location: row.location,
    link: row.link,
    timestamp: row.timestamp.toISOString(),
    stage: normalizeJobStage(row.stage, "active"),
    sourceType: row.sourceType as JobRecord["sourceType"],
    sourceConfidence: row.sourceConfidence as JobRecord["sourceConfidence"],
    extractionStatus: row.extractionStatus as JobRecord["extractionStatus"],
    jobDescriptionPreview: row.jobDescriptionPreview
  };
}

function buildSearchCondition(query: string) {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) {
    return undefined;
  }

  const terms = hasCompanyAliases(normalizedQuery)
    ? companySearchVariants(normalizedQuery)
    : [normalizedQuery];
  const conditions = terms.map((term) => {
    const escaped = term.replace(/[\\%_]/g, "\\$&");
    return sql<boolean>`${jobsTable.searchText} like ${`%${escaped}%`} escape '\\'`;
  });
  return conditions.length === 1 ? conditions[0] : or(...conditions);
}

/**
 * Rows whose search_cycle_label is still null fall back to the timestamp,
 * mirroring normalizeSearchCycleLabel() for the local store: a null row is
 * current when it was saved on or after the current cycle's first day.
 */
function buildSearchCycleCondition(
  scope: SearchCycleScope,
  cycles: readonly SearchCycleBoundary[]
) {
  if (scope === "all") {
    return undefined;
  }

  const current = getCurrentSearchCycle(cycles);
  if (!current) {
    // No cycles defined: everything counts as current.
    return scope === "current" ? undefined : sql`false`;
  }

  const currentStart = getSearchCycleStartInstant(current.startDate);

  if (scope === "current") {
    return or(
      eq(jobsTable.searchCycleLabel, current.label),
      and(
        isNull(jobsTable.searchCycleLabel),
        gte(jobsTable.timestamp, currentStart)
      )
    );
  }

  return or(
    ne(jobsTable.searchCycleLabel, current.label),
    and(isNull(jobsTable.searchCycleLabel), lt(jobsTable.timestamp, currentStart))
  );
}

const tokenStopwords = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "your",
  "this",
  "that",
  "are",
  "job",
  "jobs",
  "role",
  "position",
  "team",
  "remote"
]);

const emailHintStopwords = new Set([
  ...tokenStopwords,
  "dear",
  "hello",
  "thank",
  "thanks",
  "application",
  "applicants",
  "candidate",
  "candidates",
  "qualifications",
  "reviewed",
  "submission",
  "profile",
  "resume",
  "recruiting",
  "team",
  "regards",
  "sincerely",
  "opportunity",
  "opportunities",
  "employment"
]);

type EmailPanelInputKind = "email-like" | "query-like" | "uncertain";

const EMAIL_PANEL_MAX_RESULTS = 10;
const EMAIL_PANEL_KEYWORD_LIMIT = 240;
const EMAIL_PANEL_SEMANTIC_CANDIDATE_LIMIT = 180;
const EMAIL_PANEL_SEMANTIC_POOL_DAYS = 365;

function escapeSqlLikeToken(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function sanitizeEmailPhrase(value: string) {
  const normalized = normalizeText(value)
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, "")
    .replace(/\b(position|role|job)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized || normalized.length < 3 || normalized.length > 80) {
    return "";
  }

  if (emailHintStopwords.has(normalized)) {
    return "";
  }

  return normalized;
}

function extractEmailMatchingHints(emailText: string) {
  const companyPhrases: string[] = [];
  const rolePhrases: string[] = [];

  const roleAtCompanyPattern =
    /\binterest in (?:the )?(.{3,120}?) position at ([^\n.,;:]+)/gi;
  for (const match of emailText.matchAll(roleAtCompanyPattern)) {
    const role = sanitizeEmailPhrase(match[1] ?? "");
    const company = sanitizeEmailPhrase(match[2] ?? "");

    if (role) {
      rolePhrases.push(role);
    }

    if (company) {
      companyPhrases.push(company);
    }
  }

  const companyAtPattern = /\b(?:position|role|job)\s+at\s+([^\n.,;:]+)/gi;
  for (const match of emailText.matchAll(companyAtPattern)) {
    const company = sanitizeEmailPhrase(match[1] ?? "");
    if (company) {
      companyPhrases.push(company);
    }
  }

  const recruitingSignaturePattern =
    /\b([A-Za-z0-9&.'\- ]{2,80}?)\s+recruiting(?:\s+team)?\b/gi;
  for (const match of emailText.matchAll(recruitingSignaturePattern)) {
    const company = sanitizeEmailPhrase(match[1] ?? "");
    if (company) {
      companyPhrases.push(company);
    }
  }

  return {
    companyPhrases: uniqueValues(companyPhrases).slice(0, 5),
    rolePhrases: uniqueValues(rolePhrases).slice(0, 8)
  };
}

function classifyEmailPanelInput(rawInput: string): EmailPanelInputKind {
  const input = rawInput.trim();
  if (!input) {
    return "uncertain";
  }

  const normalized = normalizeText(input);
  const lineCount = input.split(/\r?\n/).length;
  const tokenCount = tokenize(input).length;

  const hasEmailSignals =
    /\b(dear|hello|thank you|thanks|regards|sincerely|we regret|we have decided|move forward|application|candidate|recruiting)\b/i.test(
      input
    ) || /\bposition\b/i.test(input);

  const hasQuerySignals =
    lineCount <= 2 &&
    tokenCount <= 18 &&
    normalized.length <= 160 &&
    !/\b(dear|hello|regards|sincerely)\b/i.test(input);

  if (hasEmailSignals && !hasQuerySignals) {
    return "email-like";
  }

  if (hasQuerySignals && !hasEmailSignals) {
    return "query-like";
  }

  return "uncertain";
}

function buildTokenSearchConditions(tokens: string[]) {
  return tokens
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !tokenStopwords.has(token))
    .slice(0, 10)
    .map((token) => {
      const escaped = escapeSqlLikeToken(token);
      return sql<boolean>`${jobsTable.searchText} like ${`%${escaped}%`} escape '\\'`;
    });
}

function toSearchTokens(value: string) {
  return tokenize(value)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !tokenStopwords.has(token));
}

function buildPhraseSearchConditions(tokens: string[]) {
  if (tokens.length < 2) {
    return [];
  }

  const phrases: string[] = [];
  for (let index = 0; index < tokens.length - 1; index += 1) {
    const left = tokens[index] ?? "";
    const right = tokens[index + 1] ?? "";
    if (!left || !right) {
      continue;
    }
    phrases.push(`${left} ${right}`);
  }

  return uniqueValues(phrases)
    .slice(0, 8)
    .map((phrase) => {
      const escaped = escapeSqlLikeToken(phrase);
      return sql<boolean>`${jobsTable.searchText} like ${`%${escaped}%`} escape '\\'`;
    });
}

function getDateThreshold(days: number) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

async function getCachedCount(
  key: string,
  load: () => Promise<number>
) {
  return getOrLoadCached(totalCountCache, key, load, COUNT_CACHE_MAX_ENTRIES);
}

async function getRowsByIdsInOrder(ids: string[]) {
  if (ids.length === 0) {
    return [];
  }

  const rows = await getDb()
    .select()
    .from(jobsTable)
    .where(inArray(jobsTable.id, ids));
  const order = new Map(ids.map((id, index) => [id, index]));

  return rows.sort(
    (left, right) =>
      (order.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(right.id) ?? Number.MAX_SAFE_INTEGER)
  );
}

function computeDisplayedApplyCount(autoApplyCount: number, applyAdjustment: number) {
  return Math.max(0, autoApplyCount + applyAdjustment);
}

async function countAutoAppliedActiveRecordsForDate(dateKey: string) {
  const [{ value }] = await getDb()
    .select({
      value: count()
    })
    .from(jobsTable)
    .where(
      and(
        eq(jobsTable.pool, "active"),
        eq(jobsTable.applyCountedDateKey, dateKey)
      )
    );

  return value;
}

async function persistDailyGoalsRow(row: typeof dailyGoalsTable.$inferSelect) {
  await getDb()
    .insert(dailyGoalsTable)
    .values({
      dateKey: row.dateKey,
      applyCount: row.applyCount,
      applyAdjustment: row.applyAdjustment,
      applyTarget: row.applyTarget,
      connectCount: row.connectCount,
      connectTarget: row.connectTarget,
      followCount: row.followCount,
      followTarget: row.followTarget
    })
    .onConflictDoUpdate({
      target: dailyGoalsTable.dateKey,
      set: {
        applyCount: row.applyCount,
        applyAdjustment: row.applyAdjustment,
        applyTarget: row.applyTarget,
        connectCount: row.connectCount,
        connectTarget: row.connectTarget,
        followCount: row.followCount,
        followTarget: row.followTarget
      }
    });
}

function mapGoalsRow(
  row: typeof dailyGoalsTable.$inferSelect,
  autoApplyCount: number
): DailyGoalsState {
  return {
    dateKey: row.dateKey,
    goals: {
      apply: {
        label: "Apply",
        count: computeDisplayedApplyCount(autoApplyCount, row.applyAdjustment),
        target: row.applyTarget
      },
      connect: {
        label: "Connect",
        count: row.connectCount,
        target: row.connectTarget
      },
      follow: {
        label: "Follow",
        count: row.followCount,
        target: row.followTarget
      }
    }
  };
}

async function assertPostgresSchemaReady() {
  const db = getDb();
  const healthResult = await db.execute(sql`
    select
      to_regclass('public.jobs')::text as "jobsTable",
      to_regclass('public.daily_goals')::text as "dailyGoalsTable",
      to_regclass('public.search_cycles')::text as "searchCyclesTable",
      to_regclass('public.__drizzle_migrations')::text as "migrationsTable"
  `);
  const health = healthResult[0] as
    | {
        jobsTable: string | null;
        dailyGoalsTable: string | null;
        searchCyclesTable: string | null;
        migrationsTable: string | null;
      }
    | undefined;

  if (
    !health?.jobsTable ||
    !health?.dailyGoalsTable ||
    !health?.searchCyclesTable ||
    !health?.migrationsTable
  ) {
    throw new Error(
      "Postgres schema is missing required tables. Run `pnpm db:migrate` with DATABASE_URL_UNPOOLED before starting the app."
    );
  }

  // Tables existing is not enough: 0005-0008 add and remove columns. Compare
  // the newest row Drizzle recorded with the last journal entry the code
  // was built from (see lib/db/migration-check.ts).
  const latestResult = await db.execute(sql`
    select created_at as "createdAt"
    from public.__drizzle_migrations
    order by created_at desc
    limit 1
  `);
  const latestApplied = latestResult[0] as
    | { createdAt: number | string | bigint | null }
    | undefined;
  const mismatch = describeMigrationMismatch(latestApplied, migrationJournal.entries);

  if (mismatch) {
    // In production the error page hides the message, so a hard failure would
    // leave the owner staring at "couldn't load" with no hint. Log loudly to
    // the Vercel function logs and keep serving; opt into a hard stop with
    // JOB_DESK_STRICT_MIGRATIONS=true. Development and tests always throw.
    const strict =
      process.env.NODE_ENV !== "production" ||
      process.env.JOB_DESK_STRICT_MIGRATIONS === "true";
    if (strict) {
      throw new Error(mismatch);
    }
    console.error(`[job-desk] migration version mismatch: ${mismatch}`);
  }
}

async function seedPostgresIfExplicitlyEnabled() {
  if (!shouldExplicitlySeedPostgres()) {
    return;
  }

  const db = getDb();
  const [{ value: total }] = await db
    .select({
      value: count()
    })
    .from(jobsTable);

  if (total > 0) {
    return;
  }

  const seedState = getDefaultSeedState();
  await db.insert(jobsTable).values(
    [...seedState.activeJobs, ...seedState.rejectedJobs].map((record) => ({
      ...record,
      searchText: buildSearchText(record),
      timestamp: new Date(record.timestamp)
    }))
  );

  await db.insert(dailyGoalsTable).values({
    dateKey: seedState.dailyGoals.dateKey,
    applyCount: seedState.dailyGoals.goals.apply.count,
    applyAdjustment: seedState.dailyGoals.goals.apply.count,
    applyTarget: seedState.dailyGoals.goals.apply.target,
    connectCount: seedState.dailyGoals.goals.connect.count,
    connectTarget: seedState.dailyGoals.goals.connect.target,
    followCount: seedState.dailyGoals.goals.follow.count,
    followTarget: seedState.dailyGoals.goals.follow.target
  });
}

async function ensurePostgresReady() {
  if (!hasDatabaseUrl()) {
    if (process.env.VERCEL) {
      throw new Error(
        "DATABASE_URL is missing on Vercel. Configure DATABASE_URL and DATABASE_URL_UNPOOLED before deploying."
      );
    }

    throw new Error(
      "DATABASE_URL is not set. Use the local fallback only for offline development or tests."
    );
  }

  await assertPostgresSchemaReady();
  await seedPostgresIfExplicitlyEnabled();
}

export async function ensureDatabaseReady() {
  if (initialized) {
    return;
  }

  if (shouldUseLocalFallback()) {
    await ensureLocalStoreReady();
    await seedLocalStoreIfNeeded();
  } else {
    await ensurePostgresReady();
  }

  initialized = true;
}

export async function getSearchCycles(): Promise<SearchCycle[]> {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getLocalSearchCycles();
  }

  if (searchCyclesCache && searchCyclesCache.expiresAt > Date.now()) {
    return searchCyclesCache.value;
  }

  const rows = await getDb()
    .select()
    .from(searchCyclesTable)
    .orderBy(asc(searchCyclesTable.startDate), asc(searchCyclesTable.id));
  const cycles = rows.map(mapSearchCycleRow);
  searchCyclesCache = { value: cycles, expiresAt: Date.now() + QUERY_CACHE_TTL_MS };
  return cycles;
}

export async function createSearchCycle(input: SearchCycleInput): Promise<SearchCycle> {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    const created = await insertLocalSearchCycle(input);
    clearQueryCaches();
    return created;
  }

  const [row] = await getDb()
    .insert(searchCyclesTable)
    .values({
      label: input.label,
      startDate: input.startDate,
      endDate: input.endDate,
      title: input.title,
      goals: [...input.goals],
      note: input.note,
      imageSrc: input.imageSrc
    })
    .returning();
  clearQueryCaches();
  return mapSearchCycleRow(row);
}

export async function updateSearchCycle(
  id: number,
  patch: SearchCyclePatch
): Promise<SearchCycle> {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    const updated = await updateLocalSearchCycle(id, patch);
    clearQueryCaches();
    return updated;
  }

  const [row] = await getDb()
    .update(searchCyclesTable)
    .set({
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.goals !== undefined ? { goals: [...patch.goals] } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.imageSrc !== undefined ? { imageSrc: patch.imageSrc } : {}),
      updatedAt: new Date()
    })
    .where(eq(searchCyclesTable.id, id))
    .returning();
  clearQueryCaches();

  if (!row) {
    throw new Error(`Search cycle ${id} does not exist.`);
  }

  return mapSearchCycleRow(row);
}

export async function getJobsByPool(pool: JobPool) {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getLocalJobsByPool(pool);
  }

  const rows = await getDb()
    .select()
    .from(jobsTable)
    .where(eq(jobsTable.pool, pool))
    .orderBy(desc(jobsTable.timestamp));

  return rows.map(mapJobRow);
}

export async function getSearchLogAnalytics(): Promise<SearchLogAnalytics> {
  await ensureDatabaseReady();
  const cycles = await getSearchCycles();

  if (shouldUseLocalFallback()) {
    const rows = (await getAllLocalRecords()).map((record) => ({
      timestamp: record.timestamp,
      pool: record.pool,
      stage: normalizeJobStage(record.stage, record.pool),
      searchCycleLabel: record.searchCycleLabel,
      company: record.company,
      channel: record.channel ?? null,
      resumeFile: record.resumeFile ?? "",
      postedDate: record.postedDate ?? null
    }));
    return buildSearchLogAnalyticsFromRows(rows, cycles);
  }

  const rows = await getDb()
    .select({
      timestamp: jobsTable.timestamp,
      pool: jobsTable.pool,
      stage: jobsTable.stage,
      searchCycleLabel: jobsTable.searchCycleLabel,
      company: jobsTable.company,
      channel: jobsTable.channel,
      resumeFile: jobsTable.resumeFile,
      postedDate: jobsTable.postedDate
    })
    .from(jobsTable);

  return buildSearchLogAnalyticsFromRows(
    rows.map((row) => ({
      timestamp: row.timestamp.toISOString(),
      pool: row.pool as JobPool,
      stage: normalizeJobStage(row.stage, row.pool as JobPool),
      searchCycleLabel: row.searchCycleLabel,
      company: row.company,
      channel: row.channel,
      resumeFile: row.resumeFile,
      postedDate: row.postedDate
    })),
    cycles
  );
}

export async function getRecentActiveJobs(
  limit = 4,
  searchCycle: SearchCycleScope = "all"
) {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getLocalRecentActiveJobs(limit, searchCycle);
  }

  const cacheKey = `recent-active:${searchCycle}:${limit}`;
  return getOrLoadCached(recentActiveCache, cacheKey, async () => {
    const cycles = await getSearchCycles();
    const rows = await getDb()
      .select(getJobListPreviewSelection())
      .from(jobsTable)
      .where(
        and(
          eq(jobsTable.pool, "active"),
          buildSearchCycleCondition(searchCycle, cycles)
        )
      )
      .orderBy(desc(jobsTable.timestamp))
      .limit(limit);

    return rows.map(mapJobListRow);
  }, RECENT_CACHE_MAX_ENTRIES);
}

export async function getActiveJobById(id: string) {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getLocalActiveJobById(id);
  }

  const row = (
    await getDb()
      .select()
      .from(jobsTable)
      .where(and(eq(jobsTable.pool, "active"), eq(jobsTable.id, id)))
      .limit(1)
  )[0];

  return row ? mapJobRow(row) : null;
}

export async function getJobsPage(input: {
  pool: JobPool;
  page?: number;
  pageSize?: number;
  searchCycle?: SearchCycleScope;
}): Promise<PaginatedJobListResult> {
  await ensureDatabaseReady();

  const pageSize = input.pageSize ?? JOB_LIST_PAGE_SIZE;
  const page = normalizePageNumber(input.page);
  const searchCycle = input.searchCycle ?? "all";

  if (shouldUseLocalFallback()) {
    return getLocalJobsPage({
      pool: input.pool,
      page,
      pageSize,
      searchCycle
    });
  }

  const cacheKey = `jobs-page:${input.pool}:${searchCycle}:${page}:${pageSize}`;
  const cachedPage = readCache(paginatedResultCache, cacheKey);
  if (cachedPage) {
    return cachedPage;
  }

  const cycles = await getSearchCycles();
  const whereClause = and(
    eq(jobsTable.pool, input.pool),
    buildSearchCycleCondition(searchCycle, cycles)
  );
  const totalCount = await getCachedCount(`jobs-count:${input.pool}:${searchCycle}`, async () => {
    const [{ value }] = await getDb()
      .select({ value: count() })
      .from(jobsTable)
      .where(whereClause);

    return value;
  });

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;
  const rows = await getDb()
    .select(getJobListPreviewSelection())
    .from(jobsTable)
    .where(whereClause)
    .orderBy(desc(jobsTable.timestamp))
    .limit(pageSize)
    .offset(offset);

  const pageResult = buildPaginatedJobListResult(
    rows.map(mapJobListRow),
    safePage,
    pageSize,
    totalCount
  );
  writeCache(paginatedResultCache, cacheKey, pageResult, PAGE_CACHE_MAX_ENTRIES);
  return pageResult;
}

export async function searchActiveJobsPage(input: {
  query: string;
  page?: number;
  pageSize?: number;
  searchCycle?: SearchCycleScope;
}): Promise<PaginatedJobListResult> {
  return searchJobsPage({
    ...input,
    pool: "active"
  });
}

export async function searchJobsPage(input: {
  pool: JobPool;
  query: string;
  page?: number;
  pageSize?: number;
  searchCycle?: SearchCycleScope;
}): Promise<PaginatedJobListResult> {
  await ensureDatabaseReady();

  const pageSize = input.pageSize ?? JOB_LIST_PAGE_SIZE;
  const page = normalizePageNumber(input.page);
  const searchCondition = buildSearchCondition(input.query);
  const searchCycle = input.searchCycle ?? "all";

  if (shouldUseLocalFallback()) {
    return searchLocalJobsPage({
      pool: input.pool,
      query: input.query,
      page,
      pageSize,
      searchCycle
    });
  }

  const normalizedQuery = normalizeText(input.query);
  const cacheKey = `search-page:${input.pool}:${searchCycle}:${normalizedQuery}:${page}:${pageSize}`;
  const cachedPage = readCache(paginatedResultCache, cacheKey);
  if (cachedPage) {
    return cachedPage;
  }

  const cycles = await getSearchCycles();
  const whereClause = and(
    eq(jobsTable.pool, input.pool),
    buildSearchCycleCondition(searchCycle, cycles),
    searchCondition
  );
  const totalCount = await getCachedCount(
    `search-count:${input.pool}:${searchCycle}:${normalizedQuery}`,
    async () => {
      const [{ value }] = await getDb()
        .select({ value: count() })
        .from(jobsTable)
        .where(whereClause);

      return value;
    }
  );

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;
  const rows = await getDb()
    .select(getJobListPreviewSelection())
    .from(jobsTable)
    .where(whereClause)
    .orderBy(desc(jobsTable.timestamp))
    .limit(pageSize)
    .offset(offset);

  const pageResult = buildPaginatedJobListResult(
    rows.map(mapJobListRow),
    safePage,
    pageSize,
    totalCount
  );
  writeCache(paginatedResultCache, cacheKey, pageResult, PAGE_CACHE_MAX_ENTRIES);
  return pageResult;
}

export type RecordSearchScope = "active_current" | "active_older" | "rejected";

export interface RecordSearchHit extends JobListItem {
  pool: JobPool;
  scope: RecordSearchScope;
}

export interface RecordSearchResult {
  query: string;
  counts: Record<RecordSearchScope, number>;
  /** Newest first, at most `limit` per scope. */
  records: RecordSearchHit[];
}

/**
 * One query against every record: Active in the current cycle, Active in
 * older cycles, and Rejected. Used by the cross-page hint on the list pages
 * and by GET /api/records/search.
 */
export async function searchAllRecords(input: {
  query: string;
  limit?: number;
}): Promise<RecordSearchResult> {
  const query = input.query.trim();
  const limit = Math.max(1, Math.min(input.limit ?? 20, 50));
  const scopes: Array<{ scope: RecordSearchScope; pool: JobPool; cycle: SearchCycleScope }> = [
    { scope: "active_current", pool: "active", cycle: "current" },
    { scope: "active_older", pool: "active", cycle: "older" },
    { scope: "rejected", pool: "rejected", cycle: "all" }
  ];

  if (!normalizeText(query)) {
    return {
      query,
      counts: { active_current: 0, active_older: 0, rejected: 0 },
      records: []
    };
  }

  const pages = await Promise.all(
    scopes.map((entry) =>
      searchJobsPage({
        pool: entry.pool,
        query,
        page: 1,
        pageSize: limit,
        searchCycle: entry.cycle
      })
    )
  );

  const counts = { active_current: 0, active_older: 0, rejected: 0 };
  const records: RecordSearchHit[] = [];
  pages.forEach((page, index) => {
    const entry = scopes[index]!;
    counts[entry.scope] = page.totalCount;
    records.push(
      ...page.records.map((record) => ({
        ...record,
        pool: entry.pool,
        scope: entry.scope
      }))
    );
  });
  records.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return { query, counts, records };
}

export async function getActiveJobCount(searchCycle: SearchCycleScope = "all") {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getLocalActiveJobCount(searchCycle);
  }

  return getCachedCount(`active-job-count:${searchCycle}`, async () => {
    const cycles = await getSearchCycles();
    const [{ value }] = await getDb()
      .select({ value: count() })
      .from(jobsTable)
      .where(
        and(
          eq(jobsTable.pool, "active"),
          buildSearchCycleCondition(searchCycle, cycles)
        )
      );

    return value;
  });
}

export async function hasActiveJobs() {
  return (await getActiveJobCount()) > 0;
}

/**
 * Pools the duplicate check compares a new posting against. Rejected counts
 * too: re-applying to a role that already turned you down is worth a look
 * before it is saved again.
 */
export const DUPLICATE_CHECK_POOLS: readonly JobPool[] = ["active", "rejected"];

export async function getPotentialDuplicateCandidates(input: {
  company: string;
  roleTitle: string;
  link?: string;
  limit?: number;
  sinceDays?: number;
  pools?: readonly JobPool[];
}) {
  await ensureDatabaseReady();

  const limit = input.limit ?? 120;
  const sinceDays = input.sinceDays ?? 365;
  const pools = input.pools?.length ? input.pools : DUPLICATE_CHECK_POOLS;
  const normalizedCompany = normalizeText(input.company);
  const link = input.link?.trim() ?? "";
  const roleTokenConditions = buildTokenSearchConditions(tokenize(input.roleTitle));
  const thresholdDate = getDateThreshold(sinceDays);

  if (shouldUseLocalFallback()) {
    const records = (
      await Promise.all(pools.map((pool) => getLocalJobsByPool(pool)))
    )
      .flat()
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const roleTokens = tokenize(input.roleTitle).filter(
      (token) => token.length >= 3 && !tokenStopwords.has(token)
    );

    const recent = records.filter(
      (record) => new Date(record.timestamp).getTime() >= thresholdDate.getTime()
    );
    const isStrongMatch = (record: JobRecord) =>
      Boolean(
        (normalizedCompany && isSameCompany(record.company, input.company)) ||
          (link && normalizeText(record.link) === normalizeText(link))
      );
    const isTokenMatch = (record: JobRecord) =>
      roleTokens.length > 0 &&
      roleTokens.some((token) =>
        normalizeText(`${record.roleTitle} ${record.company} ${record.location}`).includes(
          token
        )
      );

    const strong = recent.filter(isStrongMatch);
    const weak = recent.filter((record) => !isStrongMatch(record) && isTokenMatch(record));
    return [...strong, ...weak].slice(0, limit);
  }

  // Every spelling of the company ("Walmart Inc.", "Wal-Mart Transportation")
  // is fetched here; the similarity score then decides what is a duplicate.
  const companyConditions = normalizedCompany
    ? companySearchVariants(input.company).map(
        (variant) =>
          sql<boolean>`lower(${jobsTable.company}) like ${`%${escapeSqlLikeToken(variant)}%`} escape '\\'`
      )
    : [];
  const strongConditions = [
    ...companyConditions,
    link ? eq(jobsTable.link, link) : undefined
  ].filter((condition): condition is Exclude<typeof condition, undefined> =>
    Boolean(condition)
  );

  const baseConditions = [
    inArray(jobsTable.pool, [...pools]),
    gte(jobsTable.timestamp, thresholdDate)
  ];

  const selectIds = async (
    condition: ReturnType<typeof or> | undefined,
    rowLimit: number,
    excludeIds: string[] = []
  ) => {
    if (!condition || rowLimit <= 0) {
      return [] as string[];
    }

    const rows = await getDb()
      .select({ id: jobsTable.id })
      .from(jobsTable)
      .where(
        and(
          ...baseConditions,
          condition,
          ...(excludeIds.length > 0 ? [notInArray(jobsTable.id, excludeIds)] : [])
        )
      )
      .orderBy(desc(jobsTable.timestamp))
      .limit(rowLimit);

    return rows.map((row) => row.id);
  };

  // Same company or same link first, so a run of loosely related titles (a
  // role token like "analyst" matches thousands of rows) cannot push the
  // records that matter out of the limit. Role-token matches fill the rest.
  const strongIds = await selectIds(
    strongConditions.length > 0 ? or(...strongConditions) : undefined,
    limit
  );
  const weakIds = await selectIds(
    roleTokenConditions.length > 0 ? or(...roleTokenConditions) : undefined,
    limit - strongIds.length,
    strongIds
  );

  const rows = await getRowsByIdsInOrder([...strongIds, ...weakIds]);
  return rows.map(mapJobRow);
}

export async function getEmailMatchCandidateRecords(input: {
  emailText: string;
  limit?: number;
  sinceDays?: number;
}) {
  await ensureDatabaseReady();

  const limit = input.limit ?? 180;
  const sinceDays = input.sinceDays ?? 365;
  const thresholdDate = getDateThreshold(sinceDays);
  const tokenConditions = buildTokenSearchConditions(tokenize(input.emailText));
  const hints = extractEmailMatchingHints(input.emailText);

  if (shouldUseLocalFallback()) {
    const active = (await getLocalJobsByPool("active")).filter(
      (record) => new Date(record.timestamp).getTime() >= thresholdDate.getTime()
    );
    const tokens = tokenize(input.emailText).filter(
      (token) => token.length >= 3 && !tokenStopwords.has(token)
    );
    const priority = active.filter((record) => {
      const companyText = normalizeText(record.company);
      const roleText = normalizeText(record.roleTitle);

      const byCompanyHint = hints.companyPhrases.some(
        (phrase) => companyText.includes(phrase)
      );
      const byRoleHint = hints.rolePhrases.some((phrase) =>
        roleText.includes(phrase)
      );

      return byCompanyHint || byRoleHint;
    });

    const broad =
      tokens.length === 0
        ? active
        : active.filter((record) => {
            const haystack = normalizeText(
              `${record.roleTitle} ${record.company} ${record.location} ${record.jobDescription}`
            );
            return tokens.some((token) => haystack.includes(token));
          });

    return [...priority, ...broad]
      .filter(
        (record, index, source) =>
          source.findIndex((entry) => entry.id === record.id) === index
      )
      .slice(0, limit);
  }

  const priorityConditions = [
    ...hints.companyPhrases.map((phrase) => {
      const escaped = escapeSqlLikeToken(phrase);
      return sql<boolean>`lower(${jobsTable.company}) like ${`%${escaped}%`} escape '\\'`;
    }),
    ...hints.rolePhrases.map((phrase) => {
      const escaped = escapeSqlLikeToken(phrase);
      return sql<boolean>`lower(${jobsTable.roleTitle}) like ${`%${escaped}%`} escape '\\'`;
    })
  ];

  const priorityIds =
    priorityConditions.length > 0
      ? (
          await getDb()
            .select({
              id: jobsTable.id
            })
            .from(jobsTable)
            .where(
              and(
                eq(jobsTable.pool, "active"),
                gte(jobsTable.timestamp, thresholdDate),
                or(...priorityConditions)
              )
            )
            .orderBy(desc(jobsTable.timestamp))
            .limit(Math.min(limit, 80))
        ).map((row) => row.id)
      : [];

  const broadWhereClause = and(
    eq(jobsTable.pool, "active"),
    gte(jobsTable.timestamp, thresholdDate),
    ...(tokenConditions.length > 0 ? [or(...tokenConditions)] : [])
  );

  const broadIds = (
    await getDb()
      .select({
        id: jobsTable.id
      })
      .from(jobsTable)
      .where(broadWhereClause)
      .orderBy(desc(jobsTable.timestamp))
      .limit(Math.min(Math.max(limit * 3, 360), 720))
  ).map((row) => row.id);

  const ids = uniqueValues([...priorityIds, ...broadIds]).slice(0, limit);
  const rows = await getRowsByIdsInOrder(ids);
  return rows.map(mapJobRow);
}

export async function searchActiveEmailPanelCandidates(input: {
  query: string;
  limit?: number;
}) {
  await ensureDatabaseReady();

  const query = input.query.trim();
  const limit = input.limit ?? EMAIL_PANEL_KEYWORD_LIMIT;
  const tokens = toSearchTokens(query);
  const searchCondition = buildSearchCondition(query);
  const tokenConditions = buildTokenSearchConditions(tokens);
  const phraseConditions = buildPhraseSearchConditions(tokens);

  if (
    !query ||
    (!searchCondition && tokenConditions.length === 0 && phraseConditions.length === 0)
  ) {
    return [] as JobRecord[];
  }

  if (shouldUseLocalFallback()) {
    const normalizedQuery = normalizeText(query);
    const active = await getLocalJobsByPool("active");
    return active
      .filter((record) => {
        const haystack = normalizeText(
          `${record.company} ${record.roleTitle} ${record.location}`
        );
        if (haystack.includes(normalizedQuery)) {
          return true;
        }

        return tokens.some((token) => haystack.includes(token));
      })
      .slice(0, limit);
  }

  const broadMatchConditions = [
    searchCondition,
    ...tokenConditions
  ].filter((condition): condition is Exclude<typeof condition, undefined> =>
    Boolean(condition)
  );

  const strictIds = searchCondition
    ? (
        await getDb()
          .select({
            id: jobsTable.id
          })
          .from(jobsTable)
          .where(and(eq(jobsTable.pool, "active"), searchCondition))
          .orderBy(desc(jobsTable.timestamp))
          .limit(Math.min(Math.max(limit, 80), 140))
      ).map((row) => row.id)
    : [];

  const phraseIds =
    phraseConditions.length > 0
      ? (
          await getDb()
            .select({
              id: jobsTable.id
            })
            .from(jobsTable)
            .where(
              and(eq(jobsTable.pool, "active"), or(...phraseConditions))
            )
            .orderBy(desc(jobsTable.timestamp))
            .limit(Math.min(Math.max(limit, 120), 180))
        ).map((row) => row.id)
      : [];

  const broadIds =
    broadMatchConditions.length > 0
      ? (
          await getDb()
            .select({
              id: jobsTable.id
            })
            .from(jobsTable)
            .where(and(eq(jobsTable.pool, "active"), or(...broadMatchConditions)))
            .orderBy(desc(jobsTable.timestamp))
            .limit(Math.min(Math.max(limit * 2, 360), 720))
        ).map((row) => row.id)
      : [];

  const ids = uniqueValues([...strictIds, ...phraseIds, ...broadIds]).slice(
    0,
    Math.max(limit, EMAIL_PANEL_MAX_RESULTS)
  );
  const rows = await getRowsByIdsInOrder(ids);
  return rows.map(mapJobRow);
}

function toKeywordEmailMatches(
  query: string,
  candidates: JobRecord[]
): EmailMatch[] {
  const normalizedQuery = normalizeText(query);

  return candidates
    .map((record) => {
      const roleOverlap = tokenOverlapScore(query, record.roleTitle);
      const companyOverlap = tokenOverlapScore(query, record.company);
      const locationOverlap = tokenOverlapScore(query, record.location);
      const combinedOverlap = tokenOverlapScore(
        query,
        `${record.roleTitle} ${record.company}`
      );
      const exactCompanyMention =
        record.company.trim().length > 0 &&
        normalizedQuery.includes(normalizeText(record.company));

      const score =
        roleOverlap * 0.5 +
        companyOverlap * 0.55 +
        combinedOverlap * 0.35 +
        locationOverlap * 0.05 +
        (exactCompanyMention ? 0.2 : 0);
      const reasons: string[] = [];

      if (roleOverlap > 0.12) {
        reasons.push("Matched role keywords");
      }

      if (companyOverlap > 0.12 || exactCompanyMention) {
        reasons.push("Matched company keywords");
      }

      if (reasons.length === 0 && score > 0.1) {
        reasons.push("Matched title/company keywords");
      }

      return {
        record,
        score,
        reasons
      } satisfies EmailMatch;
    })
    .filter((match) => match.score > 0.12);
}

function mergeEmailMatches(...groups: EmailMatch[][]) {
  const merged = new Map<string, EmailMatch>();

  for (const group of groups) {
    for (const match of group) {
      const existing = merged.get(match.record.id);
      if (!existing) {
        merged.set(match.record.id, {
          record: match.record,
          score: match.score,
          reasons: uniqueValues(match.reasons)
        });
        continue;
      }

      merged.set(match.record.id, {
        record: existing.record,
        score: Math.max(existing.score, match.score),
        reasons: uniqueValues([...existing.reasons, ...match.reasons])
      });
    }
  }

  return Array.from(merged.values())
    .sort(
      (left, right) =>
        right.score - left.score ||
        new Date(right.record.timestamp).getTime() -
          new Date(left.record.timestamp).getTime()
    )
    .slice(0, EMAIL_PANEL_MAX_RESULTS);
}

async function runSemanticEmailMatch(input: string) {
  const candidates = await getEmailMatchCandidateRecords({
    emailText: input,
    limit: EMAIL_PANEL_SEMANTIC_CANDIDATE_LIMIT,
    sinceDays: EMAIL_PANEL_SEMANTIC_POOL_DAYS
  });

  return findEmailMatches(input, candidates, EMAIL_PANEL_MAX_RESULTS);
}

async function runKeywordEmailMatch(input: string) {
  const candidates = await searchActiveEmailPanelCandidates({
    query: input,
    limit: EMAIL_PANEL_KEYWORD_LIMIT
  });

  return toKeywordEmailMatches(input, candidates)
    .sort(
      (left, right) =>
        right.score - left.score ||
        new Date(right.record.timestamp).getTime() -
          new Date(left.record.timestamp).getTime()
    )
    .slice(0, EMAIL_PANEL_MAX_RESULTS);
}

export async function insertJob(record: JobRecord) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    await insertLocalJob(record);
    clearQueryCaches();
    return;
  }

  const nextRecord = withAutoApplyMarker(record, await getSearchCycles());
  await getDb().insert(jobsTable).values({
    ...nextRecord,
    searchText: buildSearchText(nextRecord),
    timestamp: new Date(nextRecord.timestamp)
  });
  clearQueryCaches();
}

export async function insertJobsWithoutGoalEffects(records: JobRecord[]) {
  assertWritable();
  await ensureDatabaseReady();

  if (records.length === 0) {
    return;
  }

  if (shouldUseLocalFallback()) {
    await insertLocalJobsWithoutGoalEffects(records);
    clearQueryCaches();
    return;
  }

  const cycles = await getSearchCycles();
  await getDb().insert(jobsTable).values(
    records.map((record) => ({
      ...record,
      stage: normalizeJobStage(record.stage, record.pool),
      searchCycleLabel: normalizeSearchCycleLabel(
        record.searchCycleLabel,
        record.timestamp,
        cycles
      ),
      searchText: buildSearchText(record),
      applyCountedDateKey: record.applyCountedDateKey ?? null,
      timestamp: new Date(record.timestamp)
    }))
  );
  clearQueryCaches();
}

export async function updateJobRecord(record: JobRecord) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    await updateLocalJobRecord(record);
    clearQueryCaches();
    return;
  }

  const cycles = await getSearchCycles();
  await getDb()
    .update(jobsTable)
    .set({
      roleTitle: record.roleTitle,
      company: record.company,
      location: record.location,
      link: record.link,
      jobDescription: record.jobDescription,
      searchText: buildSearchText(record),
      timestamp: new Date(record.timestamp),
      pool: record.pool,
      stage: normalizeJobStage(record.stage, record.pool),
      searchCycleLabel: normalizeSearchCycleLabel(
        record.searchCycleLabel,
        record.timestamp,
        cycles
      ),
      comments: record.comments,
      applyCountedDateKey: record.applyCountedDateKey,
      sourceType: record.sourceType,
      sourceConfidence: record.sourceConfidence,
      extractionStatus: record.extractionStatus,
      ...(record.channel !== undefined ? { channel: record.channel } : {}),
      ...(record.resumeFile !== undefined ? { resumeFile: record.resumeFile } : {}),
      ...(record.postedDate !== undefined ? { postedDate: record.postedDate } : {})
    })
    .where(eq(jobsTable.id, record.id));
  clearQueryCaches();
}

export async function updateJobApplicationDetails(
  id: string,
  details: { channel: ApplicationChannel | null; resumeFile: string; postedDate: string | null }
) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    const record = (await getAllLocalRecords()).find((job) => job.id === id);
    if (record) {
      await updateLocalJobRecord({ ...record, ...details });
    }
    clearQueryCaches();
    return;
  }

  await getDb()
    .update(jobsTable)
    .set({
      channel: details.channel,
      resumeFile: details.resumeFile,
      postedDate: details.postedDate
    })
    .where(eq(jobsTable.id, id));
  clearQueryCaches();
}

export async function updateComments(id: string, comments: string) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    await updateLocalComments(id, comments);
    clearQueryCaches();
    return;
  }

  await getDb().update(jobsTable).set({ comments }).where(eq(jobsTable.id, id));
  clearQueryCaches();
}

export async function updateJobStage(id: string, stage: JobStage) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    await updateLocalJobStage(id, stage);
    clearQueryCaches();
    return;
  }

  await getDb()
    .update(jobsTable)
    .set({ stage: normalizeJobStage(stage, "active") })
    .where(and(eq(jobsTable.id, id), eq(jobsTable.pool, "active")));
  clearQueryCaches();
}

/**
 * SQL form of stageAfterArchive(): "No Response" becomes "Rejected", any
 * advanced stage is kept so the Search Log still shows how far it went.
 */
function archivedStageSql() {
  return sql<string>`case when ${jobsTable.stage} = 'no_response' then 'rejected' else ${jobsTable.stage} end`;
}

export async function archiveJobRecord(id: string) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    await archiveLocalJob(id);
    clearQueryCaches();
    return;
  }

  await getDb()
    .update(jobsTable)
    .set({
      pool: "rejected",
      stage: archivedStageSql()
    })
    .where(eq(jobsTable.id, id));
  clearQueryCaches();
}

function staleActiveWhereClause(now: Date) {
  return and(
    eq(jobsTable.pool, "active"),
    eq(jobsTable.stage, "no_response"),
    lt(jobsTable.timestamp, getStaleActiveThreshold(now))
  );
}

/** Active records at "No Response" saved more than STALE_ACTIVE_DAYS ago. */
export async function findStaleActiveJobs(now = new Date()) {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return findLocalStaleActiveJobs(now);
  }

  const rows = await getDb()
    .select()
    .from(jobsTable)
    .where(staleActiveWhereClause(now))
    .orderBy(desc(jobsTable.timestamp));

  return rows.map(mapJobRow);
}

/**
 * Archives every stale Active record in one statement, using the same
 * pool/stage transition as archiveJobRecord() plus a system note in comments:
 * "Auto-archived: no response for over a year (saved Sep 6, 2025)". The date
 * is rendered in America/New_York to match formatDate().
 */
export async function archiveStaleActiveJobs(now = new Date()) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    const result = await archiveLocalStaleActiveJobs(now);
    clearQueryCaches();
    return result;
  }

  const noteSql = sql<string>`${AUTO_ARCHIVE_NOTE_PREFIX} || ' (saved ' || to_char(${jobsTable.timestamp} at time zone 'America/New_York', 'Mon FMDD, YYYY') || ')'`;
  const rows = await getDb()
    .update(jobsTable)
    .set({
      pool: "rejected",
      stage: archivedStageSql(),
      comments: sql<string>`case when btrim(${jobsTable.comments}) = '' then ${noteSql} else rtrim(${jobsTable.comments}) || E'\n' || ${noteSql} end`
    })
    .where(staleActiveWhereClause(now))
    .returning({ id: jobsTable.id });
  clearQueryCaches();

  return { archivedIds: rows.map((row) => row.id) };
}

export async function deleteJobRecord(id: string) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    await deleteLocalJob(id);
    clearQueryCaches();
    return;
  }

  await getDb().delete(jobsTable).where(eq(jobsTable.id, id));
  clearQueryCaches();
}

async function getTodayDailyGoalsRow() {
  const today = getEasternDateKey();
  const existing = (
    await getDb()
      .select()
      .from(dailyGoalsTable)
      .where(eq(dailyGoalsTable.dateKey, today))
      .limit(1)
  )[0];

  if (existing) {
    return existing;
  }

  const seeded = goalSeedForToday();
  await getDb().insert(dailyGoalsTable).values(seeded).onConflictDoNothing();

  return (
    (
      await getDb()
        .select()
        .from(dailyGoalsTable)
        .where(eq(dailyGoalsTable.dateKey, today))
        .limit(1)
    )[0] ?? seeded
  );
}

export async function getDailyGoalsState() {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getLocalDailyGoalsState();
  }

  const row = await getTodayDailyGoalsRow();
  const autoApplyCount = await countAutoAppliedActiveRecordsForDate(row.dateKey);
  return mapGoalsRow(row, autoApplyCount);
}

export async function updateDailyGoalState(input: {
  goal: GoalKey;
  kind: "increment" | "target";
  value?: number;
}) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return updateLocalDailyGoalState(input);
  }

  const row = await getTodayDailyGoalsRow();
  const autoApplyCount = await countAutoAppliedActiveRecordsForDate(row.dateKey);

  if (input.kind === "increment") {
    if (input.goal === "apply") {
      row.applyAdjustment += 1;
    } else if (input.goal === "connect") {
      row.connectCount += 1;
    } else {
      row.followCount += 1;
    }
  } else if (typeof input.value === "number" && input.value > 0) {
    if (input.goal === "apply") {
      row.applyTarget = input.value;
    } else if (input.goal === "connect") {
      row.connectTarget = input.value;
    } else {
      row.followTarget = input.value;
    }
  }

  row.applyCount = computeDisplayedApplyCount(autoApplyCount, row.applyAdjustment);
  await persistDailyGoalsRow(row);
  clearQueryCaches();

  return mapGoalsRow(row, autoApplyCount);
}

export async function repairTodayConnectGoalBaseline(input?: {
  count?: number;
  target?: number;
}) {
  assertWritable();
  await ensureDatabaseReady();

  const countValue = Math.max(0, Math.trunc(input?.count ?? 0));
  const targetValue = Math.max(1, Math.trunc(input?.target ?? 10));

  if (shouldUseLocalFallback()) {
    return repairLocalTodayConnectGoalBaseline({
      count: countValue,
      target: targetValue
    });
  }

  const row = await getTodayDailyGoalsRow();
  const autoApplyCount = await countAutoAppliedActiveRecordsForDate(row.dateKey);

  row.connectCount = countValue;
  row.connectTarget = targetValue;
  row.applyCount = computeDisplayedApplyCount(autoApplyCount, row.applyAdjustment);

  await persistDailyGoalsRow(row);
  clearQueryCaches();
  return mapGoalsRow(row, autoApplyCount);
}

export async function matchEmailAgainstActiveRecords(emailText: string) {
  const input = emailText.trim();
  if (!input) {
    return [];
  }

  const inputKind = classifyEmailPanelInput(input);

  if (inputKind === "email-like") {
    const semanticMatches = await runSemanticEmailMatch(input);
    if (semanticMatches.length >= EMAIL_PANEL_MAX_RESULTS) {
      return semanticMatches;
    }

    const keywordMatches = await runKeywordEmailMatch(input);
    return mergeEmailMatches(semanticMatches, keywordMatches);
  }

  if (inputKind === "query-like") {
    const [keywordMatches, semanticMatches] = await Promise.all([
      runKeywordEmailMatch(input),
      runSemanticEmailMatch(input)
    ]);
    return mergeEmailMatches(keywordMatches, semanticMatches);
  }

  const [keywordMatches, semanticMatches] = await Promise.all([
    runKeywordEmailMatch(input),
    runSemanticEmailMatch(input)
  ]);

  return mergeEmailMatches(keywordMatches, semanticMatches);
}


export async function resetDatabaseForTests() {
  initialized = false;
  clearQueryCaches();

  if (shouldUseLocalFallback()) {
    await resetLocalStoreForTests();
    return;
  }

  const db = getDb();
  await db.execute(sql`drop table if exists daily_goals`);
  await db.execute(sql`drop table if exists jobs`);
  await db.execute(sql`drop table if exists search_cycles`);
}

/** Identity fields of every record, for planning data fixes. */
export async function getIdentityRecords(): Promise<IdentityRecord[]> {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return (await getAllLocalRecords()).map((record) => ({
      id: record.id,
      pool: record.pool,
      company: record.company,
      roleTitle: record.roleTitle,
      location: record.location,
      timestamp: record.timestamp
    }));
  }

  const rows = await getDb()
    .select({
      id: jobsTable.id,
      pool: jobsTable.pool,
      company: jobsTable.company,
      roleTitle: jobsTable.roleTitle,
      location: jobsTable.location,
      timestamp: jobsTable.timestamp
    })
    .from(jobsTable)
    .orderBy(desc(jobsTable.timestamp));

  return rows.map((row) => ({
    ...row,
    pool: row.pool === "rejected" ? "rejected" : "active",
    timestamp: row.timestamp.toISOString()
  }));
}

/** Writes only company, role title and location (and the search text). */
export async function updateJobIdentityFields(
  id: string,
  fields: { company: string; roleTitle: string; location: string }
) {
  assertWritable();
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    const record = (await getAllLocalRecords()).find((job) => job.id === id);
    if (record) {
      await updateLocalJobRecord({ ...record, ...fields });
    }
    clearQueryCaches();
    return;
  }

  await getDb()
    .update(jobsTable)
    .set({
      company: fields.company,
      roleTitle: fields.roleTitle,
      location: fields.location,
      searchText: buildSearchText(fields)
    })
    .where(eq(jobsTable.id, id));
  clearQueryCaches();
}

export async function getAllRecords() {
  await ensureDatabaseReady();

  if (shouldUseLocalFallback()) {
    return getAllLocalRecords();
  }

  const rows = await getDb().select().from(jobsTable).orderBy(desc(jobsTable.timestamp));
  return rows.map(mapJobRow);
}

export async function resetCurrentEnvironmentToSeedState() {
  initialized = false;
  clearQueryCaches();

  if (shouldUseLocalFallback()) {
    await resetLocalStoreToSeedState();
    initialized = true;
    return;
  }

  await ensurePostgresReady();
  const db = getDb();
  const seedState = getDefaultSeedState();

  await db.delete(dailyGoalsTable);
  await db.delete(jobsTable);

  await db.insert(jobsTable).values(
    [...seedState.activeJobs, ...seedState.rejectedJobs].map((record) => ({
      ...record,
      searchText: buildSearchText(record),
      applyCountedDateKey: record.applyCountedDateKey ?? null,
      timestamp: new Date(record.timestamp)
    }))
  );
  await db.insert(dailyGoalsTable).values({
    dateKey: seedState.dailyGoals.dateKey,
    applyCount: seedState.dailyGoals.goals.apply.count,
    applyAdjustment: seedState.dailyGoals.goals.apply.count,
    applyTarget: seedState.dailyGoals.goals.apply.target,
    connectCount: seedState.dailyGoals.goals.connect.count,
    connectTarget: seedState.dailyGoals.goals.connect.target,
    followCount: seedState.dailyGoals.goals.follow.count,
    followTarget: seedState.dailyGoals.goals.follow.target
  });

  initialized = true;
  clearQueryCaches();
}
