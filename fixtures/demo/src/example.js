// The sample accepts JSON data, not executable JavaScript.
export function parseExpression(expression) {
  return JSON.parse(expression);
}
export function total(values) {
  return values.reduce((sum, value) => sum + value, 0);
}
