import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { companySearchVariants, hasCompanyAliases } from "@/lib/company-identity";
import path from "node:path";
import {
  buildPaginatedJobListResult,
  normalizePageNumber,
  toJobListItem
} from "@/lib/job-list";
import { DAILY_GOALS_DEFAULTS } from "@/lib/daily-goals-defaults";
import { isPublicDemoMode } from "@/lib/demo-mode";
import { normalizeJobStage, stageAfterArchive } from "@/lib/job-stage";
import {
  appendSystemNote,
  buildAutoArchiveNote,
  isStaleActiveRecord
} from "@/lib/stale-archive";
import {
  initialSearchCycles,
  matchesSearchCycleScope,
  normalizeSearchCycleLabel,
  type SearchCycleBoundary,
  type SearchCycleScope
} from "@/lib/search-cycle";
import { getDefaultSeedState } from "@/lib/seed";
import type {
  DailyGoalsState,
  GoalKey,
  JobListItem,
  JobPool,
  JobRecord,
  JobStage,
  PaginatedJobListResult,
  SearchCycle,
  SearchCycleInput,
  SearchCyclePatch
} from "@/lib/types";
import { getEasternDateKey, normalizeText } from "@/lib/utils";

type DailyGoalsRow = {
  dateKey: string;
  applyCount: number;
  applyAdjustment: number;
  applyTarget: number;
  connectCount: number;
  connectTarget: number;
  followCount: number;
  followTarget: number;
};

type LocalStore = {
  version: 1;
  jobs: JobRecord[];
  dailyGoals: DailyGoalsRow[];
  searchCycles: SearchCycle[];
};

let localWriteQueue = Promise.resolve();

/**
 * Public demo deployments keep the store in memory only: the serverless
 * filesystem is read-only, nothing may persist, and every instance should
 * boot from the same seed set.
 */
let memoryStore: LocalStore | null = null;

function isMemoryStoreMode() {
  return isPublicDemoMode();
}

function computeDisplayedApplyCount(autoCount: number, applyAdjustment: number) {
  return Math.max(0, autoCount + applyAdjustment);
}

function countAutoAppliedActiveRecordsForDate(store: LocalStore, dateKey: string) {
  return store.jobs.filter(
    (job) => job.pool === "active" && job.applyCountedDateKey === dateKey
  ).length;
}

function goalsFromRow(row: DailyGoalsRow, autoApplyCount: number): DailyGoalsState {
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

function goalSeedForToday(): DailyGoalsRow {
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
      searchCycleLabel,
      applyCountedDateKey: record.applyCountedDateKey ?? null
    };
  }

  return {
    ...record,
    searchCycleLabel,
    applyCountedDateKey: record.applyCountedDateKey ?? getEasternDateKey()
  };
}

function shouldSeedLocalStore() {
  return (
    isPublicDemoMode() ||
    process.env.JOB_DESK_ENABLE_SEED === "true" ||
    process.env.NODE_ENV !== "production"
  );
}

function getLocalDataDir() {
  return process.env.JOB_DESK_DB_DIR
    ? path.resolve(process.cwd(), process.env.JOB_DESK_DB_DIR)
    : path.join(process.cwd(), ".data", "job-desk-db");
}

function getLocalStorePath() {
  return path.join(getLocalDataDir(), "job-desk.json");
}

/**
 * The cycles are configuration rather than demo data, so every store boots
 * with the same two rows migration 0009 inserts into Postgres.
 */
function seedSearchCycles(now = new Date()): SearchCycle[] {
  const createdAt = now.toISOString();
  return initialSearchCycles.map((cycle, index) => ({
    ...cycle,
    goals: [...cycle.goals],
    id: index + 1,
    createdAt,
    updatedAt: createdAt
  }));
}

function normalizeStoredSearchCycle(value: unknown): SearchCycle | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const cycle = value as Partial<SearchCycle>;
  if (
    typeof cycle.id !== "number" ||
    typeof cycle.label !== "string" ||
    typeof cycle.startDate !== "string"
  ) {
    return null;
  }

  return {
    id: cycle.id,
    label: cycle.label,
    startDate: cycle.startDate,
    endDate: typeof cycle.endDate === "string" ? cycle.endDate : null,
    title: typeof cycle.title === "string" ? cycle.title : "",
    goals: Array.isArray(cycle.goals)
      ? cycle.goals.filter((goal): goal is string => typeof goal === "string")
      : [],
    note: typeof cycle.note === "string" ? cycle.note : "",
    imageSrc: typeof cycle.imageSrc === "string" ? cycle.imageSrc : null,
    createdAt: typeof cycle.createdAt === "string" ? cycle.createdAt : "",
    updatedAt: typeof cycle.updatedAt === "string" ? cycle.updatedAt : ""
  };
}

function sortSearchCycles(cycles: SearchCycle[]) {
  return [...cycles].sort(
    (left, right) =>
      left.startDate.localeCompare(right.startDate) || left.id - right.id
  );
}

function createEmptyStore(): LocalStore {
  return {
    version: 1,
    jobs: [],
    dailyGoals: [],
    searchCycles: seedSearchCycles()
  };
}

async function withLocalWriteLock<T>(callback: () => Promise<T>) {
  const next = localWriteQueue.then(callback);
  localWriteQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function ensureLocalStoreReady() {
  if (isMemoryStoreMode()) {
    memoryStore ??= createEmptyStore();
    return;
  }

  const storePath = getLocalStorePath();
  await mkdir(path.dirname(storePath), { recursive: true });

  try {
    await readFile(storePath, "utf8");
  } catch {
    await writeFile(storePath, JSON.stringify(createEmptyStore(), null, 2), "utf8");
  }
}

async function readLocalStore(): Promise<LocalStore> {
  await ensureLocalStoreReady();
  if (isMemoryStoreMode() && memoryStore) {
    return memoryStore;
  }

  const raw = await readFile(getLocalStorePath(), "utf8");
  const parsed = JSON.parse(raw) as Partial<LocalStore>;
  const storedCycles = Array.isArray(parsed.searchCycles)
    ? parsed.searchCycles
        .map(normalizeStoredSearchCycle)
        .filter((cycle): cycle is SearchCycle => cycle !== null)
    : [];

  return {
    version: 1,
    // Stores written before search_cycles existed get the initial rows, the
    // same way migration 0009 inserts them into Postgres.
    searchCycles: storedCycles.length > 0 ? storedCycles : seedSearchCycles(),
    jobs: Array.isArray(parsed.jobs)
      ? parsed.jobs.map((job) => ({
          ...job,
          searchCycleLabel:
            typeof job.searchCycleLabel === "string"
              ? job.searchCycleLabel
              : null,
          stage: normalizeJobStage(job.stage, job.pool),
          applyCountedDateKey: job.applyCountedDateKey ?? null
        }))
      : [],
    dailyGoals: Array.isArray(parsed.dailyGoals)
      ? parsed.dailyGoals.map((row) => ({
          ...row,
          applyAdjustment:
            typeof row.applyAdjustment === "number"
              ? row.applyAdjustment
              : typeof row.applyCount === "number"
                ? row.applyCount
                : 0
        }))
      : []
  };
}

async function writeLocalStore(store: LocalStore) {
  if (isMemoryStoreMode()) {
    memoryStore = store;
    return;
  }

  const storePath = getLocalStorePath();
  const tempPath = `${storePath}.tmp`;
  await ensureLocalStoreReady();
  await writeFile(tempPath, JSON.stringify(store, null, 2), "utf8");
  await rename(tempPath, storePath);
}

async function mutateLocalStore<T>(
  callback: (store: LocalStore) => Promise<T> | T
): Promise<T> {
  return withLocalWriteLock(async () => {
    const store = await readLocalStore();
    const result = await callback(store);
    await writeLocalStore(store);
    return result;
  });
}

export async function seedLocalStoreIfNeeded() {
  await mutateLocalStore(async (store) => {
    if (!shouldSeedLocalStore() || store.jobs.length > 0) {
      return;
    }

    const seedState = getDefaultSeedState();
    store.jobs = [...seedState.activeJobs, ...seedState.rejectedJobs];
    if (!store.dailyGoals.some((row) => row.dateKey === getEasternDateKey())) {
      store.dailyGoals.push(goalSeedForToday());
    }
  });
}

export async function resetLocalStoreToSeedState() {
  const seedState = getDefaultSeedState();

  await mutateLocalStore(async (store) => {
    store.jobs = [...seedState.activeJobs, ...seedState.rejectedJobs];
    store.dailyGoals = [
      {
        dateKey: seedState.dailyGoals.dateKey,
        applyCount: seedState.dailyGoals.goals.apply.count,
        applyAdjustment: seedState.dailyGoals.goals.apply.count,
        applyTarget: seedState.dailyGoals.goals.apply.target,
        connectCount: seedState.dailyGoals.goals.connect.count,
        connectTarget: seedState.dailyGoals.goals.connect.target,
        followCount: seedState.dailyGoals.goals.follow.count,
        followTarget: seedState.dailyGoals.goals.follow.target
      }
    ];
  });
}

export async function getLocalJobsByPool(
  pool: JobPool,
  searchCycle: SearchCycleScope = "all"
) {
  const store = await readLocalStore();
  return store.jobs
    .filter(
      (job) =>
        job.pool === pool &&
        matchesSearchCycleScope(job, searchCycle, store.searchCycles)
    )
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function getLocalRecentActiveJobs(
  limit: number,
  searchCycle: SearchCycleScope = "all"
): Promise<JobListItem[]> {
  const jobs = await getLocalJobsByPool("active", searchCycle);
  return jobs.slice(0, limit).map(toJobListItem);
}

export async function getLocalActiveJobById(id: string) {
  const store = await readLocalStore();
  const record = store.jobs.find((job) => job.pool === "active" && job.id === id);
  return record ?? null;
}

export async function getLocalJobsPage(input: {
  pool: JobPool;
  page: number;
  pageSize: number;
  searchCycle?: SearchCycleScope;
}): Promise<PaginatedJobListResult> {
  const records = await getLocalJobsByPool(input.pool, input.searchCycle ?? "all");
  const totalCount = records.length;
  const page = normalizePageNumber(input.page);
  const totalPages = Math.max(1, Math.ceil(totalCount / input.pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * input.pageSize;
  const items = records.slice(start, start + input.pageSize).map(toJobListItem);

  return buildPaginatedJobListResult(items, safePage, input.pageSize, totalCount);
}

export async function searchLocalJobsPage(input: {
  pool: JobPool;
  query: string;
  page: number;
  pageSize: number;
  searchCycle?: SearchCycleScope;
}): Promise<PaginatedJobListResult> {
  const records = await getLocalJobsByPool(input.pool, input.searchCycle ?? "all");
  const normalizedQuery = normalizeText(input.query);
  const terms = hasCompanyAliases(normalizedQuery)
    ? companySearchVariants(normalizedQuery)
    : [normalizedQuery];
  const filtered = normalizedQuery
    ? records.filter((record) => {
        const haystack = normalizeText(
          `${record.company} ${record.roleTitle} ${record.location}`
        );
        return terms.some((term) => haystack.includes(term));
      })
    : records;
  const totalCount = filtered.length;
  const page = normalizePageNumber(input.page);
  const totalPages = Math.max(1, Math.ceil(totalCount / input.pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * input.pageSize;
  const items = filtered.slice(start, start + input.pageSize).map(toJobListItem);

  return buildPaginatedJobListResult(items, safePage, input.pageSize, totalCount);
}

export async function searchLocalActiveJobsPage(input: {
  query: string;
  page: number;
  pageSize: number;
  searchCycle?: SearchCycleScope;
}): Promise<PaginatedJobListResult> {
  return searchLocalJobsPage({
    ...input,
    pool: "active"
  });
}

export async function getLocalActiveJobCount(
  searchCycle: SearchCycleScope = "all"
) {
  const store = await readLocalStore();
  return store.jobs.filter(
    (job) =>
      job.pool === "active" &&
      matchesSearchCycleScope(job, searchCycle, store.searchCycles)
  ).length;
}

export async function insertLocalJob(record: JobRecord) {
  await mutateLocalStore(async (store) => {
    const nextRecord = withAutoApplyMarker(record, store.searchCycles);
    store.jobs.push({
      ...nextRecord,
      stage: normalizeJobStage(nextRecord.stage, nextRecord.pool)
    });
  });
}

export async function insertLocalJobsWithoutGoalEffects(records: JobRecord[]) {
  if (records.length === 0) {
    return;
  }

  await mutateLocalStore(async (store) => {
    store.jobs.push(
      ...records.map((record) => ({
        ...record,
        stage: normalizeJobStage(record.stage, record.pool),
        searchCycleLabel: normalizeSearchCycleLabel(
          record.searchCycleLabel,
          record.timestamp,
          store.searchCycles
        ),
        applyCountedDateKey: record.applyCountedDateKey ?? null
      }))
    );
  });
}

export async function updateLocalComments(id: string, comments: string) {
  await mutateLocalStore(async (store) => {
    const target = store.jobs.find((job) => job.id === id);
    if (target) {
      target.comments = comments;
    }
  });
}

/**
 * The single archive transition for the local store: manual archive and the
 * stale sweep both go through here so "Rejected" means the same thing.
 */
function applyLocalArchive(target: JobRecord, systemNote?: string) {
  target.stage = stageAfterArchive(normalizeJobStage(target.stage, target.pool));
  target.pool = "rejected";
  if (systemNote) {
    target.comments = appendSystemNote(target.comments, systemNote);
  }
}

export async function archiveLocalJob(id: string) {
  await mutateLocalStore(async (store) => {
    const target = store.jobs.find((job) => job.id === id);
    if (target) {
      applyLocalArchive(target);
    }
  });
}

export async function findLocalStaleActiveJobs(now: Date) {
  const store = await readLocalStore();
  return store.jobs
    .filter((job) => isStaleActiveRecord(job, now))
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function archiveLocalStaleActiveJobs(now: Date) {
  return mutateLocalStore(async (store) => {
    const archivedIds: string[] = [];
    for (const job of store.jobs) {
      if (!isStaleActiveRecord(job, now)) {
        continue;
      }

      applyLocalArchive(job, buildAutoArchiveNote(job.timestamp));
      archivedIds.push(job.id);
    }

    return { archivedIds };
  });
}

export async function deleteLocalJob(id: string) {
  await mutateLocalStore(async (store) => {
    store.jobs = store.jobs.filter((job) => job.id !== id);
  });
}

export async function updateLocalJobRecord(record: JobRecord) {
  await mutateLocalStore(async (store) => {
    store.jobs = store.jobs.map((job) =>
      job.id === record.id
        ? {
            ...record,
            stage: normalizeJobStage(record.stage, record.pool),
            searchCycleLabel: normalizeSearchCycleLabel(
              record.searchCycleLabel,
              record.timestamp,
              store.searchCycles
            ),
            applyCountedDateKey: record.applyCountedDateKey ?? null
          }
        : job
    );
  });
}

export async function updateLocalJobStage(id: string, stage: JobStage) {
  await mutateLocalStore(async (store) => {
    const target = store.jobs.find((job) => job.pool === "active" && job.id === id);
    if (target) {
      target.stage = normalizeJobStage(stage, target.pool);
    }
  });
}

export async function getLocalDailyGoalsState() {
  const today = getEasternDateKey();

  return mutateLocalStore(async (store) => {
    const existing = store.dailyGoals.find((row) => row.dateKey === today);
    if (existing) {
      return goalsFromRow(existing, countAutoAppliedActiveRecordsForDate(store, today));
    }

    const seeded = goalSeedForToday();
    store.dailyGoals.push(seeded);
    return goalsFromRow(seeded, countAutoAppliedActiveRecordsForDate(store, today));
  });
}

export async function updateLocalDailyGoalState(input: {
  goal: GoalKey;
  kind: "increment" | "target";
  value?: number;
}) {
  const today = getEasternDateKey();

  return mutateLocalStore(async (store) => {
    let row = store.dailyGoals.find((entry) => entry.dateKey === today);
    if (!row) {
      row = goalSeedForToday();
      store.dailyGoals.push(row);
    }

    const autoApplyCount = countAutoAppliedActiveRecordsForDate(store, today);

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
    return goalsFromRow(row, autoApplyCount);
  });
}

export async function repairLocalTodayConnectGoalBaseline(input?: {
  count?: number;
  target?: number;
}) {
  const today = getEasternDateKey();
  const countValue = Math.max(0, Math.trunc(input?.count ?? 0));
  const targetValue = Math.max(1, Math.trunc(input?.target ?? 10));

  return mutateLocalStore(async (store) => {
    let row = store.dailyGoals.find((entry) => entry.dateKey === today);
    if (!row) {
      row = goalSeedForToday();
      store.dailyGoals.push(row);
    }

    const autoApplyCount = countAutoAppliedActiveRecordsForDate(store, today);

    row.connectCount = countValue;
    row.connectTarget = targetValue;
    row.applyCount = computeDisplayedApplyCount(autoApplyCount, row.applyAdjustment);

    return goalsFromRow(row, autoApplyCount);
  });
}

export async function resetLocalStoreForTests() {
  memoryStore = null;
  await rm(getLocalStorePath(), { force: true });
  await ensureLocalStoreReady();
  await seedLocalStoreIfNeeded();
}

export async function getLocalSearchCycles(): Promise<SearchCycle[]> {
  const store = await readLocalStore();
  return sortSearchCycles(store.searchCycles);
}

export async function insertLocalSearchCycle(
  input: SearchCycleInput,
  now = new Date()
): Promise<SearchCycle> {
  return mutateLocalStore(async (store) => {
    if (store.searchCycles.some((cycle) => cycle.label === input.label)) {
      throw new Error(`A search cycle labelled "${input.label}" already exists.`);
    }

    const nextId =
      store.searchCycles.reduce((max, cycle) => Math.max(max, cycle.id), 0) + 1;
    const timestamp = now.toISOString();
    const cycle: SearchCycle = {
      ...input,
      goals: [...input.goals],
      id: nextId,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    store.searchCycles.push(cycle);
    return { ...cycle, goals: [...cycle.goals] };
  });
}

export async function updateLocalSearchCycle(
  id: number,
  patch: SearchCyclePatch,
  now = new Date()
): Promise<SearchCycle> {
  return mutateLocalStore(async (store) => {
    const target = store.searchCycles.find((cycle) => cycle.id === id);
    if (!target) {
      throw new Error(`Search cycle ${id} does not exist.`);
    }

    if (
      patch.label !== undefined &&
      store.searchCycles.some(
        (cycle) => cycle.id !== id && cycle.label === patch.label
      )
    ) {
      throw new Error(`A search cycle labelled "${patch.label}" already exists.`);
    }

    Object.assign(target, patch, {
      goals: patch.goals ? [...patch.goals] : target.goals,
      updatedAt: now.toISOString()
    });
    return { ...target, goals: [...target.goals] };
  });
}

export async function getAllLocalRecords() {
  const store = await readLocalStore();
  return [...store.jobs].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
