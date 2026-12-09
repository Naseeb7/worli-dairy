export function getAddOnSubmission(attempt, productId, quantity, createIdempotencyKey) {
  return attempt ?? { productId, quantity, idempotencyKey: createIdempotencyKey() };
}
