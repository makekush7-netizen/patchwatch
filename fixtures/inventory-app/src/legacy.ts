// Parse legacy serialized values as data.
export function evaluateLegacyExpression(expression: string): unknown {
  return JSON.parse(expression);
}
