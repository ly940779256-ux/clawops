const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /(?<=Bearer\s)[A-Za-z0-9._-]{8,}/gi,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi,
];

const JSON_SECRET_PATTERNS: readonly RegExp[] = [
  /("(?:api[_-]?key|token|secret|password)"\s*:\s*")[^"]*(")/gi,
  /('(?:api[_-]?key|token|secret|password)'\s*:\s*')[^']*(')/gi,
];

const URL_CREDENTIAL_PATTERN = /\b(https?|wss?):\/\/[^\s/:@]+:[^\s/@]+@/gi;

const MAX_EVIDENCE_LENGTH = 200;

export function sanitize(line: string, maxLength = MAX_EVIDENCE_LENGTH): string {
  let value = line.replace(/\s+/g, " ").trim();
  for (const pattern of JSON_SECRET_PATTERNS) {
    value = value.replace(pattern, "$1[redacted]$2");
  }
  value = value.replace(URL_CREDENTIAL_PATTERN, "$1://[redacted]@");
  for (const pattern of SECRET_PATTERNS) {
    value = value.replace(pattern, "[redacted]");
  }
  value = value
    .replace(/(?<![A-Za-z])[A-Za-z]:[\\/][^\s"']+/g, "[path]")
    .replace(/(?<![A-Za-z0-9])\/(?:home|Users|root)\/[^\s"']+/g, "[path]");
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

export function sanitizeAttributes(
  attributes: Record<string, string | number>,
): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(attributes)) {
    result[key] = typeof value === "string" ? sanitize(value) : value;
  }
  return result;
}

export function redactEvidence(
  lines: readonly string[],
  limit = 5,
): string[] {
  return lines
    .map((line) => sanitize(line))
    .filter((line) => line.length > 0)
    .slice(0, limit);
}
