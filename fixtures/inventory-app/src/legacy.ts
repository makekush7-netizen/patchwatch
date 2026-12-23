// Planted security issue for static scanning only.
export function evaluateLegacyExpression(expression: string): unknown {
  return eval(expression);
}
