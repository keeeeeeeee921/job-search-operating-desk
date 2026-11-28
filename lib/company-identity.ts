/**
 * One key per employer, so the same company spelled several ways ("Walmart",
 * "Walmart Inc.", "Wal-Mart Transportation" is a different unit but the same
 * employer for a "did I apply there" check) is treated as one company by the
 * duplicate check, search and email matching. Stored values are never
 * rewritten by this module; it only decides when two names are the same.
 *
 * Kept free of server imports so it can run in the browser bundle too.
 */

/** Legal and filler words that never tell two employers apart. */
const FILLER_WORDS = new Set([
  "the",
  "inc",
  "incorporated",
  "llc",
  "l l c",
  "lp",
  "llp",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "na",
  "n a",
  "usa",
  "us",
  "u s",
  "united",
  "states",
  "america",
  "com"
]);

/**
 * Spellings that normalization alone cannot join, keyed by the canonical key.
 * Each entry lists the other keys (after normalization) that mean the same
 * employer. Based on the variants found in the stored records (2026-11-28).
 */
const ALIAS_GROUPS: Record<string, string[]> = {
  walmart: ["wal mart", "walmart data ventures", "walmart connect", "wal mart transportation", "wal mart canada"],
  jpmorgan: ["jpmorganchase", "jpmorgan chase", "jp morgan", "jp morgan chase", "j p morgan", "jpmorgan chase &"],
  "home depot": ["home depot management"],
  fedex: ["federal express", "fedex ground", "fedex freight", "fedex services"],
  amazon: ["amazon jobs", "amazon web services", "amazon web services aws", "aws", "amazon services"],
  disney: ["walt disney", "walt disney company", "disney experiences", "walt disney parks and resorts"],
  "red bull": ["redbull"],
  "thermo fisher scientific": ["thermofisher", "thermo fisher"],
  "liberty mutual": ["liberty mutual insurance"],
  "kaiser permanente": ["kaiser"],
  tiktok: ["bytedance"],
  "7 eleven": ["7eleven", "seven eleven"],
  citi: ["citibank", "citigroup"],
  "victoria s secret": ["victoria s secret &"],
  "cushman & wakefield": ["cushman wakefield"]
};

const canonicalByAlias = new Map<string, string>();
for (const [canonical, aliases] of Object.entries(ALIAS_GROUPS)) {
  canonicalByAlias.set(canonical, canonical);
  for (const alias of aliases) {
    canonicalByAlias.set(alias, canonical);
  }
}

/**
 * Scraping noise that ends up in the company field and is safe to drop when
 * comparing names. cleanCompanyNoise() removes the same noise from stored
 * values (see lib/field-noise.ts).
 */
function stripComparisonNoise(value: string) {
  return value
    .replace(/\s+share\s+show\s+more\s+options\s*$/i, "")
    .replace(/\s*\([^)]*\)\s*/g, " ");
}

function normalizeWords(value: string) {
  const words = stripComparisonNoise(value)
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9&]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  // Drop filler words, but never all of them ("The Company" stays itself).
  const kept = words.filter((word) => !FILLER_WORDS.has(word));
  return (kept.length > 0 ? kept : words).join(" ");
}

/**
 * Comparable key for an employer name. Two names with the same key are the
 * same employer as far as this app is concerned.
 */
export function companyKey(name: string) {
  const normalized = normalizeWords(name);
  if (!normalized) {
    return "";
  }

  const direct = canonicalByAlias.get(normalized);
  if (direct) {
    return direct;
  }

  // "Walmart Data Ventures" style units: match the longest alias that the
  // name starts with, so a business unit maps to its parent.
  let best = "";
  for (const alias of canonicalByAlias.keys()) {
    if (
      alias.length > best.length &&
      (normalized === alias || normalized.startsWith(`${alias} `))
    ) {
      best = alias;
    }
  }

  return best ? canonicalByAlias.get(best) ?? normalized : normalized;
}

export function isSameCompany(left: string, right: string) {
  const leftKey = companyKey(left);
  return Boolean(leftKey) && leftKey === companyKey(right);
}

/**
 * Lowercase substrings to look for in stored company / search text when
 * looking up `name`: the name itself, its key, and every known alias spelled
 * the ways it is commonly written ("wal mart" also as "wal-mart", "walmart").
 */
export function companySearchVariants(name: string) {
  const variants = new Set<string>();
  const add = (value: string) => {
    const trimmed = value.trim().toLowerCase();
    if (trimmed.length >= 2) {
      variants.add(trimmed);
    }
  };

  add(name.replace(/\s+/g, " "));
  const key = companyKey(name);
  if (!key) {
    return [...variants];
  }

  add(key);
  const canonicalHasAliases = Object.prototype.hasOwnProperty.call(ALIAS_GROUPS, key);
  if (canonicalHasAliases) {
    for (const alias of ALIAS_GROUPS[key] ?? []) {
      add(alias);
      add(alias.replace(/ /g, "-"));
      add(alias.replace(/ /g, ""));
    }
    add(key.replace(/ /g, "-"));
    add(key.replace(/ /g, ""));
  }

  return [...variants];
}

/**
 * True when the whole of `query` is a company name with known alias
 * spellings ("walmart", "Wal-Mart"). A longer query such as "walmart pricing"
 * is not widened, so search stays a plain substring match there.
 */
export function hasCompanyAliases(query: string) {
  return canonicalByAlias.has(normalizeWords(query));
}
