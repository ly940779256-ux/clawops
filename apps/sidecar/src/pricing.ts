const PRICING: Record<string, { input: number; output: number }> = {
  "deepseek-flash": { input: 0.3, output: 1.2 },
  "deepseek-v4-pro": { input: 1.32, output: 3.96 },
};

export function estimatedCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const modelId = model.split("/").at(-1) ?? model;
  const price = PRICING[modelId];
  if (!price) return 0;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}
