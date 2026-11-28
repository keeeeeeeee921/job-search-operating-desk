import type { EmailMatch, JobRecord } from "@/lib/types";
import { companySearchVariants } from "@/lib/company-identity";
import { normalizeText, tokenOverlapScore } from "@/lib/utils";

export function findEmailMatches(
  emailText: string,
  records: JobRecord[],
  maxResults = 5
) {
  const normalizedEmail = normalizeText(emailText);

  return records
    .map((record) => {
      let score = 0;
      const reasons: string[] = [];

      if (
        record.company.trim() &&
        companySearchVariants(record.company).some((variant) =>
          normalizedEmail.includes(variant)
        )
      ) {
        score += 0.45;
        reasons.push("Company appears in the email");
      }

      const roleScore = tokenOverlapScore(emailText, record.roleTitle);
      if (roleScore > 0.1) {
        score += roleScore * 0.25;
        reasons.push("Role wording overlaps");
      }

      const descriptionScore = tokenOverlapScore(
        emailText,
        record.jobDescription
      );
      if (descriptionScore > 0.08) {
        score += descriptionScore * 0.15;
        reasons.push("Description keywords overlap");
      }

      // Keep ranking purely semantic so older exact matches are not
      // suppressed by unrelated recency bias.

      return { record, score, reasons } satisfies EmailMatch;
    })
    .filter((item) => item.score > 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults);
}

const ROLE_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "for",
  "in",
  "of",
  "the",
  "to",
  "with",
  "job",
  "role",
  "position"
]);

// First words of company names that say nothing on their own, so "Data"
// alone never counts as a partial company match.
const GENERIC_COMPANY_WORDS = new Set([
  "american",
  "bank",
  "data",
  "first",
  "global",
  "group",
  "international",
  "national",
  "new",
  "north",
  "united"
]);

function toWords(value: string) {
  return value
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9&]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function roleWords(value: string) {
  return toWords(value).filter(
    (word) =>
      word !== "&" &&
      !ROLE_STOPWORDS.has(word) &&
      // Requisition numbers such as "AMZ10563821" are not role words.
      !/\d{4,}/.test(word)
  );
}

/**
 * How well a short "role title + company" query matches one record's company:
 * 1 when the full name or a known alias appears as whole words, 0.6 when only
 * its first distinctive word does, else 0. Returns the query words it used so
 * they are not counted again as role words.
 */
function matchCompany(queryWords: string[], company: string) {
  const paddedQuery = ` ${queryWords.join(" ")} `;
  const variants = companySearchVariants(company)
    .map((variant) => toWords(variant).join(" "))
    .filter((variant) => variant.length >= 2)
    .sort((left, right) => right.length - left.length);

  for (const variant of variants) {
    if (paddedQuery.includes(` ${variant} `)) {
      return { score: 1, usedWords: new Set(variant.split(" ")) };
    }
  }

  const firstWord = toWords(company).find((word) => !ROLE_STOPWORDS.has(word));
  if (
    firstWord &&
    firstWord.length >= 4 &&
    !GENERIC_COMPANY_WORDS.has(firstWord) &&
    queryWords.includes(firstWord)
  ) {
    return { score: 0.6, usedWords: new Set([firstWord]) };
  }

  return { score: 0, usedWords: new Set<string>() };
}

/**
 * Ranks Active records for a short "role title + company" query, the way
 * rejections are usually matched. A record whose company matches always ranks
 * above one that only shares generic role words ("Data Analyst").
 */
export function findRoleCompanyMatches(
  query: string,
  records: JobRecord[],
  maxResults = 10
): EmailMatch[] {
  const queryWords = toWords(query);
  if (queryWords.length === 0) {
    return [];
  }

  return records
    .map((record) => {
      const company = record.company.trim()
        ? matchCompany(queryWords, record.company)
        : { score: 0, usedWords: new Set<string>() };

      const queryRoleWords = new Set(
        roleWords(query).filter((word) => !company.usedWords.has(word))
      );
      const recordRoleWords = new Set(roleWords(record.roleTitle));
      let shared = 0;
      queryRoleWords.forEach((word) => {
        if (recordRoleWords.has(word)) {
          shared += 1;
        }
      });

      // Mostly "how many of the words you typed are in this title", so a
      // long title is not punished; a little of the reverse breaks ties.
      const roleScore =
        queryRoleWords.size === 0 || recordRoleWords.size === 0
          ? 0
          : (shared / queryRoleWords.size) * 0.65 +
            (shared / recordRoleWords.size) * 0.35;

      const score = company.score * 0.55 + roleScore * 0.45;
      const reasons: string[] = [];
      if (company.score === 1) {
        reasons.push("Company matches");
      } else if (company.score > 0) {
        reasons.push("Company partly matches");
      }
      if (shared > 0) {
        reasons.push(`Role: ${shared} of ${queryRoleWords.size} words match`);
      }

      return { record, score, reasons } satisfies EmailMatch;
    })
    .filter(
      (match) =>
        match.score >= 0.2 &&
        // Without a company match, most of the typed role words must hit.
        (match.reasons[0]?.startsWith("Company") || match.score >= 0.3)
    )
    .sort(
      (left, right) =>
        right.score - left.score ||
        new Date(right.record.timestamp).getTime() -
          new Date(left.record.timestamp).getTime()
    )
    .slice(0, maxResults);
}
