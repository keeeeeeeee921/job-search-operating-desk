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
