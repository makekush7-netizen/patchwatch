// Deliberately risky pattern for static analysis in this owned fixture.
export function parseExpression(expression) {
  return eval(expression);
}
export function total(values) {
  return values.reduce((sum, value) => sum + value, 0);
}
