import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  createFirestoreDoc,
  getFirestoreDoc,
  queryFirestore,
  SERVER_TIMESTAMP_SENTINEL,
  updateFirestoreDoc,
} from '../services/firestoreRest.ts';
import { isValidDocumentId, sanitizeText } from '../utils/sanitize.ts';

async function logAdminAction(params: {
  idToken: string;
  actorId: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
}) {
  const logId = `log_${crypto.randomBytes(10).toString('hex')}`;
  await createFirestoreDoc(
    `audit_logs/${logId}`,
    {
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      action: params.action.slice(0, 80),
      targetType: params.targetType.slice(0, 40),
      targetId: params.targetId.slice(0, 128),
      details: params.details.slice(0, 500),
      createdAt: SERVER_TIMESTAMP_SENTINEL,
    },
    params.idToken
  );
}

export async function getAdminOverviewHandler(req: Request, res: Response): Promise<void> {
  try {
    const idToken = req.user!.idToken;

    const [profiles, exchanges, sessions, reports, reviews, auditLogs] = await Promise.all([
      queryFirestore('public_profiles', idToken, { limit: 150 }),
      queryFirestore('exchanges', idToken, { limit: 150 }),
      queryFirestore('sessions', idToken, { limit: 150 }),
      queryFirestore('reports', idToken, { limit: 100 }),
      queryFirestore('reviews', idToken, { limit: 100 }),
      queryFirestore('audit_logs', idToken, {
        orderBy: { field: 'createdAt', direction: 'DESCENDING' },
        limit: 50,
      }).catch(() => []),
    ]);

    const stats = {
      totalUsers: profiles.length,
      activeUsers: profiles.filter((u) => u.accountStatus === 'active').length,
      suspendedUsers: profiles.filter((u) => u.accountStatus !== 'active').length,
      totalExchanges: exchanges.length,
      pendingExchanges: exchanges.filter((e) => e.status === 'pending').length,
      activeExchanges: exchanges.filter((e) => e.status === 'accepted').length,
      completedExchanges: exchanges.filter((e) => e.status === 'completed').length,
      totalSessions: sessions.length,
      onlineSessions: sessions.filter((s) => s.meetingType === 'online').length,
      offlineSessions: sessions.filter((s) => s.meetingType === 'offline').length,
      openReports: reports.filter((r) => r.status === 'open' || r.status === 'reviewing').length,
      totalReviews: reviews.length,
    };

    res.json({
      stats,
      users: profiles,
      exchanges,
      reports,
      auditLogs,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to load admin overview.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function moderateUserHandler(req: Request, res: Response): Promise<void> {
  try {
    const idToken = req.user!.idToken;
    const targetUid = sanitizeText(req.params.uid, 128);
    const nextStatus = sanitizeText(req.body?.accountStatus, 20);
    const reason = sanitizeText(req.body?.reason, 300) || 'Administrative moderation review';

    if (!isValidDocumentId(targetUid) || !['active', 'suspended', 'banned'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid user ID or account status.' });
      return;
    }

    if (targetUid === req.user!.uid && nextStatus !== 'active') {
      res.status(400).json({ error: 'Administrators cannot suspend or ban their own active account.' });
      return;
    }

    const pub = await getFirestoreDoc(`public_profiles/${targetUid}`, idToken);
    if (!pub) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }

    await updateFirestoreDoc(
      `public_profiles/${targetUid}`,
      { accountStatus: nextStatus, updatedAt: SERVER_TIMESTAMP_SENTINEL },
      idToken
    );

    const priv = await getFirestoreDoc(`users/${targetUid}`, idToken);
    if (priv) {
      await updateFirestoreDoc(
        `users/${targetUid}`,
        { accountStatus: nextStatus, updatedAt: SERVER_TIMESTAMP_SENTINEL },
        idToken
      );
    }

    await logAdminAction({
      idToken,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      action: `USER_STATUS_${nextStatus.toUpperCase()}`,
      targetType: 'user',
      targetId: targetUid,
      details: reason,
    });

    const notifId = `notif_${crypto.randomBytes(10).toString('hex')}`;
    await createFirestoreDoc(
      `notifications/${notifId}`,
      {
        recipientId: targetUid,
        senderId: req.user!.uid,
        type: 'system_moderation',
        title: `Account status updated: ${nextStatus}`,
        body: reason,
        link: '/settings.html',
        relatedId: targetUid,
        read: false,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
      },
      idToken
    );

    res.json({ uid: targetUid, accountStatus: nextStatus });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to moderate user account.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function resolveReportHandler(req: Request, res: Response): Promise<void> {
  try {
    const idToken = req.user!.idToken;
    const reportId = sanitizeText(req.params.id, 128);
    const status = sanitizeText(req.body?.status, 20);
    const adminNotes = sanitizeText(req.body?.adminNotes, 500);

    if (!isValidDocumentId(reportId) || !['open', 'reviewing', 'resolved', 'dismissed'].includes(status)) {
      res.status(400).json({ error: 'Invalid report ID or status.' });
      return;
    }

    const report = await getFirestoreDoc(`reports/${reportId}`, idToken);
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    await updateFirestoreDoc(
      `reports/${reportId}`,
      { status, adminNotes, updatedAt: SERVER_TIMESTAMP_SENTINEL },
      idToken
    );

    await logAdminAction({
      idToken,
      actorId: req.user!.uid,
      actorEmail: req.user!.email,
      action: `REPORT_${status.toUpperCase()}`,
      targetType: 'report',
      targetId: reportId,
      details: adminNotes || `Updated report status to ${status}`,
    });

    res.json({ id: reportId, status, adminNotes });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to update report.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
