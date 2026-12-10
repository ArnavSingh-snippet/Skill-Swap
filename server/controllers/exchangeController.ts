import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  createFirestoreDoc,
  getFirestoreDoc,
  queryFirestore,
  SERVER_TIMESTAMP_SENTINEL,
  updateFirestoreDoc,
} from '../services/firestoreRest.ts';
import { evaluateCandidateMatches, PeerProfile } from '../services/matchingEngine.ts';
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
  introMessage: string;
  matchScore: number;
  matchExplanation: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'completed';
  requesterConfirmedComplete: boolean;
  recipientConfirmedComplete: boolean;
}

async function sendNotification(params: {
  idToken: string;
  recipientId: string;
  senderId: string;
  type: string;
  title: string;
  body: string;
  link: string;
  relatedId: string;
}) {
  const notifId = `notif_${crypto.randomBytes(10).toString('hex')}`;
  await createFirestoreDoc(
    `notifications/${notifId}`,
    {
      recipientId: params.recipientId,
      senderId: params.senderId,
      type: params.type,
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 400),
      link: params.link.slice(0, 200),
      relatedId: params.relatedId.slice(0, 128),
      read: false,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
    },
    params.idToken
  );
}

export async function createExchangeHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const recipientId = sanitizeText(req.body?.recipientId, 128);
    const introMessage = sanitizeText(req.body?.introMessage, 500);
    const requesterTeachesInput = sanitizeText(req.body?.requesterTeaches, 80);
    const recipientTeachesInput = sanitizeText(req.body?.recipientTeaches, 80);

    if (!isValidDocumentId(recipientId) || recipientId === uid) {
      res.status(400).json({ error: 'Invalid recipient user ID.' });
      return;
    }

    const [myProfile, peerProfile, existingExchanges] = await Promise.all([
      getFirestoreDoc<PeerProfile>(`public_profiles/${uid}`, idToken),
      getFirestoreDoc<PeerProfile>(`public_profiles/${recipientId}`, idToken),
      queryFirestore<ExchangeDoc>('exchanges', idToken, {
        filters: [{ field: 'participantIds', op: 'ARRAY_CONTAINS', value: uid }],
        limit: 100,
      }),
    ]);

    if (!myProfile) {
      res.status(400).json({ error: 'Please complete your SkillSwap profile before sending requests.' });
      return;
    }
    if (!peerProfile || peerProfile.accountStatus !== 'active') {
      res.status(404).json({ error: 'Target peer profile is unavailable.' });
      return;
    }

    const duplicate = existingExchanges.find(
      (ex) =>
        ex.participantIds.includes(recipientId) &&
        (ex.status === 'pending' || ex.status === 'accepted')
    );
    if (duplicate) {
      res.status(409).json({
        error: `An active or pending exchange with ${peerProfile.displayName} already exists.`,
        exchangeId: duplicate.id,
      });
      return;
    }

    // Independently verify match on the server
    const [verifiedMatch] = await evaluateCandidateMatches(myProfile, [peerProfile], {
      enrichTopWithGemini: true,
    });

    const requesterTeaches =
      requesterTeachesInput ||
      verifiedMatch?.aTeachesToB[0]?.teachSkill ||
      myProfile.teachSkills?.[0]?.name ||
      'General Mentoring';
    const recipientTeaches =
      recipientTeachesInput ||
      verifiedMatch?.bTeachesToA[0]?.teachSkill ||
      peerProfile.teachSkills?.[0]?.name ||
      'Skill Exchange';

    const exchangeId = `ex_${crypto.randomBytes(10).toString('hex')}`;
    const payload = {
      requesterId: uid,
      recipientId,
      participantIds: [uid, recipientId],
      requesterName: myProfile.displayName.slice(0, 80),
      recipientName: peerProfile.displayName.slice(0, 80),
      requesterTeaches: requesterTeaches.slice(0, 80),
      recipientTeaches: recipientTeaches.slice(0, 80),
      introMessage,
      matchScore: verifiedMatch ? verifiedMatch.compatibilityScore : 50,
      matchExplanation: (
        verifiedMatch?.explanation ||
        `${myProfile.displayName} proposed a skill exchange (${requesterTeaches} for ${recipientTeaches}).`
      ).slice(0, 600),
      status: 'pending',
      requesterConfirmedComplete: false,
      recipientConfirmedComplete: false,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await createFirestoreDoc(`exchanges/${exchangeId}`, payload, idToken);

    await sendNotification({
      idToken,
      recipientId,
      senderId: uid,
      type: 'exchange_request',
      title: `New exchange request from ${myProfile.displayName}`,
      body: `Offering ${requesterTeaches} in exchange for ${recipientTeaches}.`,
      link: `/exchanges.html?id=${exchangeId}`,
      relatedId: exchangeId,
    });

    res.status(201).json({ id: exchangeId, exchange: { id: exchangeId, ...payload }, match: verifiedMatch });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to create exchange request.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function respondExchangeHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const exchangeId = sanitizeText(req.params.id, 128);
    const decision = sanitizeText(req.body?.decision, 20);

    if (!isValidDocumentId(exchangeId) || !['accepted', 'rejected'].includes(decision)) {
      res.status(400).json({ error: 'Invalid exchange ID or decision.' });
      return;
    }

    const ex = await getFirestoreDoc<ExchangeDoc>(`exchanges/${exchangeId}`, idToken);
    if (!ex) {
      res.status(404).json({ error: 'Exchange not found.' });
      return;
    }
    if (ex.recipientId !== uid) {
      res.status(403).json({ error: 'Only the recipient can accept or reject this request.' });
      return;
    }
    if (ex.status !== 'pending') {
      res.status(400).json({ error: `Exchange is already ${ex.status}.` });
      return;
    }

    await updateFirestoreDoc(
      `exchanges/${exchangeId}`,
      { status: decision, updatedAt: SERVER_TIMESTAMP_SENTINEL },
      idToken
    );

    await sendNotification({
      idToken,
      recipientId: ex.requesterId,
      senderId: uid,
      type: decision === 'accepted' ? 'exchange_accepted' : 'exchange_rejected',
      title:
        decision === 'accepted'
          ? `${ex.recipientName} accepted your skill exchange!`
          : `${ex.recipientName} declined your skill exchange`,
      body:
        decision === 'accepted'
          ? `You can now chat and schedule sessions for ${ex.requesterTeaches} <-> ${ex.recipientTeaches}.`
          : `Explore other peers in SkillSwap to find another match.`,
      link: decision === 'accepted' ? `/messages.html?exchangeId=${exchangeId}` : `/explore.html`,
      relatedId: exchangeId,
    });

    res.json({ id: exchangeId, status: decision });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to update exchange status.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function cancelExchangeHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const exchangeId = sanitizeText(req.params.id, 128);

    if (!isValidDocumentId(exchangeId)) {
      res.status(400).json({ error: 'Invalid exchange ID.' });
      return;
    }

    const ex = await getFirestoreDoc<ExchangeDoc>(`exchanges/${exchangeId}`, idToken);
    if (!ex) {
      res.status(404).json({ error: 'Exchange not found.' });
      return;
    }
    if (!ex.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (!['pending', 'accepted'].includes(ex.status)) {
      res.status(400).json({ error: `Cannot cancel an exchange that is ${ex.status}.` });
      return;
    }
    if (ex.status === 'pending' && ex.requesterId !== uid) {
      res.status(403).json({ error: 'Recipients should reject pending requests rather than cancel.' });
      return;
    }

    await updateFirestoreDoc(
      `exchanges/${exchangeId}`,
      { status: 'cancelled', updatedAt: SERVER_TIMESTAMP_SENTINEL },
      idToken
    );

    const otherId = ex.requesterId === uid ? ex.recipientId : ex.requesterId;
    const actorName = ex.requesterId === uid ? ex.requesterName : ex.recipientName;
    await sendNotification({
      idToken,
      recipientId: otherId,
      senderId: uid,
      type: 'exchange_cancelled',
      title: `Exchange cancelled by ${actorName}`,
      body: `The skill exchange (${ex.requesterTeaches} <-> ${ex.recipientTeaches}) was cancelled.`,
      link: `/exchanges.html`,
      relatedId: exchangeId,
    });

    res.json({ id: exchangeId, status: 'cancelled' });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to cancel exchange.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function confirmCompletionHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const exchangeId = sanitizeText(req.params.id, 128);

    if (!isValidDocumentId(exchangeId)) {
      res.status(400).json({ error: 'Invalid exchange ID.' });
      return;
    }

    const ex = await getFirestoreDoc<ExchangeDoc>(`exchanges/${exchangeId}`, idToken);
    if (!ex) {
      res.status(404).json({ error: 'Exchange not found.' });
      return;
    }
    if (!ex.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Only exchange participants can confirm completion.' });
      return;
    }
    if (ex.status !== 'accepted') {
      res.status(400).json({ error: 'Only accepted exchanges can be marked completed.' });
      return;
    }

    const isRequester = ex.requesterId === uid;
    const requesterConfirmedComplete = isRequester ? true : ex.requesterConfirmedComplete;
    const recipientConfirmedComplete = !isRequester ? true : ex.recipientConfirmedComplete;
    const bothConfirmed = requesterConfirmedComplete && recipientConfirmedComplete;
    const nextStatus = bothConfirmed ? 'completed' : 'accepted';

    const updateFields: Record<string, unknown> = {
      status: nextStatus,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };
    if (isRequester) {
      updateFields.requesterConfirmedComplete = true;
    } else {
      updateFields.recipientConfirmedComplete = true;
    }

    await updateFirestoreDoc(`exchanges/${exchangeId}`, updateFields, idToken);

    const otherId = isRequester ? ex.recipientId : ex.requesterId;
    const actorName = isRequester ? ex.requesterName : ex.recipientName;
    await sendNotification({
      idToken,
      recipientId: otherId,
      senderId: uid,
      type: 'exchange_completed',
      title: bothConfirmed
        ? `Exchange completed with ${actorName}!`
        : `${actorName} confirmed exchange completion`,
      body: bothConfirmed
        ? `Both participants confirmed completion. You can now submit a verified review.`
        : `Please confirm completion on your Exchanges page once your sessions are finished.`,
      link: `/exchanges.html?id=${exchangeId}`,
      relatedId: exchangeId,
    });

    res.json({
      id: exchangeId,
      status: nextStatus,
      requesterConfirmedComplete,
      recipientConfirmedComplete,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to confirm completion.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
