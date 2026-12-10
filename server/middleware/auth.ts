import type { Request, Response, NextFunction } from 'express';
import { verifyFirebaseIdToken } from '../config/firebase.ts';
import { env } from '../config/env.ts';
import { getFirestoreDoc } from '../services/firestoreRest.ts';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  idToken: string;
  isAdmin: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
      return;
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken || idToken.length > 4096) {
      res.status(401).json({ error: 'Invalid authorization token.' });
      return;
    }

    const decoded = await verifyFirebaseIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    const emailVerified = Boolean(decoded.email_verified);

    let isAdmin = false;
    if (emailVerified) {
      if (email === env.initialAdminEmail) {
        isAdmin = true;
      } else {
        try {
          const adminDoc = await getFirestoreDoc(`admins/${decoded.uid}`, idToken);
          isAdmin = Boolean(adminDoc);
        } catch {
          isAdmin = false;
        }
      }
    }

    req.user = {
      uid: decoded.uid,
      email,
      emailVerified,
      name: typeof decoded.name === 'string' ? decoded.name : email.split('@')[0] || 'Member',
      idToken,
      isAdmin,
    };

    next();
  } catch (err) {
    res.status(401).json({
      error: 'Invalid or expired authentication session.',
      details: err instanceof Error ? err.message : 'Token verification failed',
    });
  }
}

export function requireVerifiedEmail(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.emailVerified) {
    res.status(403).json({
      error: 'Please verify your email address before performing this action.',
      code: 'EMAIL_NOT_VERIFIED',
    });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.emailVerified || !req.user.isAdmin) {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}
