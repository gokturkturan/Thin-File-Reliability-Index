import type { Request } from 'express';

/**
 * Reads a single query parameter. Repeated parameters (?as_of=a&as_of=b) come back as an
 * array from Express; those return the array so validation rejects them.
 */
export function queryParam(req: Request, name: string): unknown {
  return (req.query as Record<string, unknown>)[name];
}
