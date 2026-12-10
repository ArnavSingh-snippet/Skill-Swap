import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  createFirestoreDoc,
  getFirestoreDoc,
  SERVER_TIMESTAMP_SENTINEL,
} from '../services/firestoreRest.ts';
import { isValidDocumentId, sanitizeText } from '../utils/sanitize.ts';

interface ExchangeDoc {
  id: string;
  requesterId: string;
  recipientId: string;
  participantIds: string[];
  requesterName: string;
  recipientName: string;
  requesterTeaches: string;
  recipientTeaches: string;
  status: string;
}

export async function createReviewHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const exchangeId = sanitizeText(req.body?.exchangeId, 128);
    const rating = Number(req.body?.rating);
    const comment = sanitizeText(req.body?.comment, 1000);

    if (
      !isValidDocumentId(exchangeId) ||
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5 ||
      comment.length < 3
    ) {
      res.status(400).json({ error: 'Valid completed exchange ID, integer rating (1-5), and written feedback are required.' });
      return;
    }

    const ex = await getFirestoreDoc<ExchangeDoc>(`exchanges/${exchangeId}`, idToken);
    if (!ex) {
      res.status(404).json({ error: 'Exchange not found.' });
      return;
    }
    if (!ex.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Only participants of this exchange can submit a review.' });
      return;
    }
    if (ex.status !== 'completed') {
      res.status(400).json({ error: 'Reviews can only be submitted after both participants confirm exchange completion.' });
      return;
    }

    const isRequester = ex.requesterId === uid;
    const revieweeId = isRequester ? ex.recipientId : ex.requesterId;
    const reviewerName = isRequester ? ex.requesterName : ex.recipientName;
    const skillTaught = isRequester ? ex.recipientTeaches : ex.requesterTeaches;

    const reviewId = `${exchangeId}_${uid}`;
    const existing = await getFirestoreDoc(`reviews/${reviewId}`, idToken);
    if (existing) {
      res.status(409).json({ error: 'You have already submitted a review for this exchange.' });
      return;
    }

    const payload = {
      exchangeId,
      reviewerId: uid,
      reviewerName: reviewerName.slice(0, 80),
      revieweeId,
      rating,
      comment,
      skillTaught: skillTaught.slice(0, 80),
      createdAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await createFirestoreDoc(`reviews/${reviewId}`, payload, idToken);

    const notifId = `notif_${crypto.randomBytes(10).toString('hex')}`;
    await createFirestoreDoc(
      `notifications/${notifId}`,
      {
        recipientId: revieweeId,
        senderId: uid,
        type: 'new_review',
        title: `New ${rating}-star review from ${reviewerName}`,
        body: comment.slice(0, 200),
        link: `/profile.html?uid=${revieweeId}`,
        relatedId: reviewId,
        read: false,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
      },
      idToken
    );

    res.status(201).json({ id: reviewId, review: { id: reviewId, ...payload } });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to submit review.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function createReportHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const reportedUserId = sanitizeText(req.body?.reportedUserId, 128);
    const exchangeId = sanitizeText(req.body?.exchangeId, 128);
    const reason = sanitizeText(req.body?.reason, 120);
    const details = sanitizeText(req.body?.details, 1000);

    if (!isValidDocumentId(reportedUserId) || reportedUserId === uid || !reason || details.length < 5) {
      res.status(400).json({ error: 'Valid target user, reason, and details (min 5 chars) are required.' });
      return;
    }

    const reportId = `rep_${crypto.randomBytes(10).toString('hex')}`;
    const payload = {
      reporterId: uid,
      reportedUserId,
      exchangeId,
      reason,
      details,
      status: 'open',
      adminNotes: '',
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await createFirestoreDoc(`reports/${reportId}`, payload, idToken);
    res.status(201).json({ id: reportId, report: { id: reportId, ...payload } });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to submit report.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
