import type { Request, Response, NextFunction } from 'express';
import { assertNoMongoOperators } from '../utils/sanitize.ts';

export function sanitizeBodyMiddleware(req: Request, res: Response, next: NextFunction): void {
  try {
    if (req.body && typeof req.body === 'object') {
      assertNoMongoOperators(req.body);
    }
    if (req.query && typeof req.query === 'object') {
      assertNoMongoOperators(req.query);
    }
    next();
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid request payload.' });
  }
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const status = typeof (err as { status?: number })?.status === 'number' ? (err as { status: number }).status : 500;
  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('[SkillSwap Server Error]', message);
  res.status(status).json({
    error: status >= 500 ? 'An unexpected server error occurred.' : message,
  });
}
