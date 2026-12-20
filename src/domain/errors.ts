/** An error that maps directly to an HTTP response: { error: { code, message, details? } }. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const invalidAsOf = (value: unknown) =>
  new AppError(400, 'INVALID_AS_OF', 'as_of must be a valid calendar date in YYYY-MM-DD format', { as_of: value ?? null });
