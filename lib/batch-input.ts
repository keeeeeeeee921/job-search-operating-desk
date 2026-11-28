/**
 * Every http(s) URL in a pasted value, in order, without repeats. A one-line
 * input drops the line breaks of a pasted list, so links that run together
 * ("https://a/1https://b/2") are split at each "http(s)://" as well.
 */
export function splitJobLinks(value: string) {
  const links = (value.match(/https?:\/\/.+?(?=https?:\/\/|\s|$)/gi) ?? [])
    .map((link) => link.replace(/[,;]+$/, ""))
    .filter(Boolean);
  return Array.from(new Set(links));
}

/** Most emails one batch match will read. */
export const MAX_BATCH_EMAILS = 20;

/**
 * Several rejection emails pasted at once are separated by a line holding
 * only dashes or equals signs (three or more), e.g. "---".
 */
export function splitRejectionEmails(value: string) {
  return value
    .split(/^\s*(?:-{3,}|={3,})\s*$/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, MAX_BATCH_EMAILS);
}

/** A short label for one email in the batch list: its first non-empty line. */
export function emailPreview(value: string, maxLength = 90) {
  const firstLine =
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  return firstLine.length > maxLength
    ? `${firstLine.slice(0, maxLength - 1)}…`
    : firstLine;
}

const EMAIL_LINE_SIGNALS =
  /\b(dear|hi|hello|thank|thanks|regards|sincerely|unfortunately|regret|decided|applying|application|candidate)\b/i;

/**
 * Splits Email Match input into separate searches. "---" lines always split
 * emails. Without them, two or more short lines that do not read like an
 * email are taken as one "role title + company" search per line. Every line
 * needs two or more words, so a role on one line and a one-word company on
 * the next ("Data Analyst" / "Amazon") stays a single search.
 */
export function splitMatchInputs(value: string) {
  const emails = splitRejectionEmails(value);
  if (emails.length !== 1) {
    return emails;
  }

  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const looksLikeLines =
    lines.length >= 2 &&
    lines.every(
      (line) =>
        line.length <= 120 &&
        line.split(/\s+/).length >= 2 &&
        !EMAIL_LINE_SIGNALS.test(line)
    );

  return looksLikeLines ? lines.slice(0, MAX_BATCH_EMAILS) : emails;
}
