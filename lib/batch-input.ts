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
