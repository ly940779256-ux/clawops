const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /(?<=Bearer\s)[A-Za-z0-9._-]{8,}/gi,
  /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi,
];

const MAX_EVIDENCE_LENGTH = 200;

export function sanitize(line: string, maxLength = MAX_EVIDENCE_LENGTH): string {
  let value = line.replace(/\s+/g, " ").trim();
  for (const pattern of SECRET_PATTERNS) {
    value = value.replace(pattern, "[redacted]");
  }
  value = value
    .replace(/[A-Za-z]:\\[^\s"']+/g, "[path]")
    .replace(/\/(?:home|Users)\/[^\s"']+/g, "[path]");
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

export function redactEvidence(
  lines: readonly string[],
  limit = 5,
): string[] {
  return lines
    .slice(0, limit)
    .map((line) => sanitize(line))
    .filter((line) => line.length > 0);
}
