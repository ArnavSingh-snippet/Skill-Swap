import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  createFirestoreDoc,
  getFirestoreDoc,
  SERVER_TIMESTAMP_SENTINEL,
  updateFirestoreDoc,
} from '../services/firestoreRest.ts';
import { buildJitsiAccess, generateUnpredictableRoomId } from '../services/jitsiService.ts';
import { env } from '../config/env.ts';
import { isValidDocumentId, sanitizeText } from '../utils/sanitize.ts';

interface ExchangeDoc {
  id: string;
  requesterId: string;
  recipientId: string;
  participantIds: string[];
  requesterName: string;
  recipientName: string;
  status: string;
}

interface SessionDoc {
  id: string;
  exchangeId: string;
  participantIds: string[];
  proposerId: string;
  lastActorId: string;
  title: string;
  skillTopic: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingType: 'online' | 'offline';
  status: 'proposed' | 'accepted' | 'rejected' | 'rescheduled' | 'cancelled' | 'completed';
  jitsiRoomId: string;
  jitsiDomain: string;
  offlineLocation: {
    name: string;
    address: string;
    lat: number;
    lng: number;
    placeType: string;
    proposedBy: string;
    confirmedByRequester: boolean;
    confirmedByRecipient: boolean;
  } | null;
}

const mapCache = new Map<string, { ts: number; data: unknown[] }>();

async function notifyPartner(params: {
  idToken: string;
  recipientId: string;
  senderId: string;
  type: string;
  title: string;
  body: string;
  sessionId: string;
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
      link: `/sessions.html?id=${params.sessionId}`,
      relatedId: params.sessionId,
      read: false,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
    },
    params.idToken
  );
}

export async function createSessionHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;

    const exchangeId = sanitizeText(req.body?.exchangeId, 128);
    const title = sanitizeText(req.body?.title, 120);
    const skillTopic = sanitizeText(req.body?.skillTopic, 120);
    const date = sanitizeText(req.body?.date, 10);
    const startTime = sanitizeText(req.body?.startTime, 5);
    const endTime = sanitizeText(req.body?.endTime, 5);
    const timezone = sanitizeText(req.body?.timezone, 64) || 'UTC';
    const meetingType = sanitizeText(req.body?.meetingType, 10) as 'online' | 'offline';

    if (
      !isValidDocumentId(exchangeId) ||
      !title ||
      !skillTopic ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !/^\d{2}:\d{2}$/.test(startTime) ||
      !/^\d{2}:\d{2}$/.test(endTime) ||
      !['online', 'offline'].includes(meetingType)
    ) {
      res.status(400).json({ error: 'Invalid session scheduling fields.' });
      return;
    }

    if (endTime <= startTime) {
      res.status(400).json({ error: 'End time must be after start time.' });
      return;
    }

    const ex = await getFirestoreDoc<ExchangeDoc>(`exchanges/${exchangeId}`, idToken);
    if (!ex) {
      res.status(404).json({ error: 'Exchange not found.' });
      return;
    }
    if (!ex.participantIds.includes(uid) || ex.status !== 'accepted') {
      res.status(403).json({ error: 'Sessions can only be scheduled for your accepted exchanges.' });
      return;
    }

    let offlineLocation: SessionDoc['offlineLocation'] = null;
    if (meetingType === 'offline' && req.body?.offlineLocation) {
      const loc = req.body.offlineLocation;
      const lat = Number(loc.lat);
      const lng = Number(loc.lng);
      const locName = sanitizeText(loc.name, 140);
      const locAddress = sanitizeText(loc.address, 300);
      const placeType = sanitizeText(loc.placeType, 60) || 'Public Venue';
      if (locName && locAddress && Number.isFinite(lat) && Number.isFinite(lng)) {
        const isRequester = ex.requesterId === uid;
        offlineLocation = {
          name: locName,
          address: locAddress,
          lat,
          lng,
          placeType,
          proposedBy: uid,
          confirmedByRequester: isRequester,
          confirmedByRecipient: !isRequester,
        };
      }
    }

    const sessionId = `sess_${crypto.randomBytes(10).toString('hex')}`;
    const payload = {
      exchangeId,
      participantIds: ex.participantIds,
      proposerId: uid,
      lastActorId: uid,
      title,
      skillTopic,
      date,
      startTime,
      endTime,
      timezone,
      meetingType,
      status: 'proposed',
      jitsiRoomId: '',
      jitsiDomain: '',
      offlineLocation,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await createFirestoreDoc(`sessions/${sessionId}`, payload, idToken);

    const partnerId = ex.requesterId === uid ? ex.recipientId : ex.requesterId;
    const actorName = ex.requesterId === uid ? ex.requesterName : ex.recipientName;
    await notifyPartner({
      idToken,
      recipientId: partnerId,
      senderId: uid,
      type: 'session_proposed',
      title: `New ${meetingType} session proposed by ${actorName}`,
      body: `${title} on ${date} (${startTime}–${endTime} ${timezone}).`,
      sessionId,
    });

    res.status(201).json({ id: sessionId, session: { id: sessionId, ...payload } });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to propose session.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function respondSessionHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const sessionId = sanitizeText(req.params.id, 128);
    const decision = sanitizeText(req.body?.decision, 20);

    if (!isValidDocumentId(sessionId) || !['accepted', 'rejected'].includes(decision)) {
      res.status(400).json({ error: 'Invalid session ID or decision.' });
      return;
    }

    const session = await getFirestoreDoc<SessionDoc>(`sessions/${sessionId}`, idToken);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (!session.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (!['proposed', 'rescheduled'].includes(session.status)) {
      res.status(400).json({ error: `Session is already ${session.status}.` });
      return;
    }
    if (session.lastActorId === uid) {
      res.status(400).json({ error: 'Waiting for your peer to respond to your proposal.' });
      return;
    }

    const roomId =
      decision === 'accepted' && session.meetingType === 'online'
        ? session.jitsiRoomId || generateUnpredictableRoomId(sessionId)
        : session.jitsiRoomId || '';
    const domain =
      decision === 'accepted' && session.meetingType === 'online'
        ? env.jitsiDomain || 'meet.jit.si'
        : session.jitsiDomain || '';

    await updateFirestoreDoc(
      `sessions/${sessionId}`,
      {
        status: decision,
        lastActorId: uid,
        jitsiRoomId: roomId,
        jitsiDomain: domain,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      },
      idToken
    );

    const partnerId = session.participantIds.find((p) => p !== uid)!;
    await notifyPartner({
      idToken,
      recipientId: partnerId,
      senderId: uid,
      type: decision === 'accepted' ? 'session_accepted' : 'session_rejected',
      title:
        decision === 'accepted'
          ? `Session confirmed: ${session.title}`
          : `Session declined: ${session.title}`,
      body:
        decision === 'accepted'
          ? `${session.date} ${session.startTime}–${session.endTime} (${session.meetingType}).`
          : `Your peer declined the proposed time slot.`,
      sessionId,
    });

    res.json({ id: sessionId, status: decision, jitsiRoomId: roomId, jitsiDomain: domain });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to respond to session.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function rescheduleSessionHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const sessionId = sanitizeText(req.params.id, 128);
    const date = sanitizeText(req.body?.date, 10);
    const startTime = sanitizeText(req.body?.startTime, 5);
    const endTime = sanitizeText(req.body?.endTime, 5);
    const timezone = sanitizeText(req.body?.timezone, 64) || 'UTC';
    const meetingType = sanitizeText(req.body?.meetingType, 10) as 'online' | 'offline';

    if (
      !isValidDocumentId(sessionId) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !/^\d{2}:\d{2}$/.test(startTime) ||
      !/^\d{2}:\d{2}$/.test(endTime) ||
      endTime <= startTime ||
      !['online', 'offline'].includes(meetingType)
    ) {
      res.status(400).json({ error: 'Invalid reschedule details.' });
      return;
    }

    const session = await getFirestoreDoc<SessionDoc>(`sessions/${sessionId}`, idToken);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (!session.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (['rejected', 'cancelled', 'completed'].includes(session.status)) {
      res.status(400).json({ error: `Cannot reschedule a ${session.status} session.` });
      return;
    }

    await updateFirestoreDoc(
      `sessions/${sessionId}`,
      {
        date,
        startTime,
        endTime,
        timezone,
        meetingType,
        status: 'rescheduled',
        lastActorId: uid,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      },
      idToken
    );

    const partnerId = session.participantIds.find((p) => p !== uid)!;
    await notifyPartner({
      idToken,
      recipientId: partnerId,
      senderId: uid,
      type: 'session_rescheduled',
      title: `Session rescheduled: ${session.title}`,
      body: `New proposed slot: ${date} ${startTime}–${endTime} ${timezone}.`,
      sessionId,
    });

    res.json({ id: sessionId, status: 'rescheduled' });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to reschedule session.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function updateSessionLifecycleHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const sessionId = sanitizeText(req.params.id, 128);
    const nextStatus = sanitizeText(req.body?.status, 20);

    if (!isValidDocumentId(sessionId) || !['cancelled', 'completed'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid status transition.' });
      return;
    }

    const session = await getFirestoreDoc<SessionDoc>(`sessions/${sessionId}`, idToken);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (!session.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (nextStatus === 'completed' && session.status !== 'accepted') {
      res.status(400).json({ error: 'Only accepted sessions can be marked completed.' });
      return;
    }
    if (['rejected', 'cancelled', 'completed'].includes(session.status)) {
      res.status(400).json({ error: `Session is already ${session.status}.` });
      return;
    }

    await updateFirestoreDoc(
      `sessions/${sessionId}`,
      {
        status: nextStatus,
        lastActorId: uid,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      },
      idToken
    );

    const partnerId = session.participantIds.find((p) => p !== uid)!;
    await notifyPartner({
      idToken,
      recipientId: partnerId,
      senderId: uid,
      type: nextStatus === 'cancelled' ? 'session_cancelled' : 'session_accepted',
      title:
        nextStatus === 'cancelled'
          ? `Session cancelled: ${session.title}`
          : `Session completed: ${session.title}`,
      body: `${session.date} ${session.startTime}–${session.endTime}.`,
      sessionId,
    });

    res.json({ id: sessionId, status: nextStatus });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to update session.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function getJitsiAccessHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const sessionId = sanitizeText(req.params.id, 128);

    if (!isValidDocumentId(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }

    const session = await getFirestoreDoc<SessionDoc>(`sessions/${sessionId}`, idToken);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (!session.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Only exchange participants can join this meeting.' });
      return;
    }
    if (session.meetingType !== 'online' || session.status !== 'accepted') {
      res.status(400).json({ error: 'Video room is only available for accepted online sessions.' });
      return;
    }

    const roomName = session.jitsiRoomId || generateUnpredictableRoomId(sessionId);
    const access = buildJitsiAccess({
      roomName,
      userId: uid,
      displayName: req.user!.name,
      email: req.user!.email,
    });

    res.json(access);
  } catch (err) {
    res.status(500).json({
      error: 'Failed to authorize video room access.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function updateOfflineLocationHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const sessionId = sanitizeText(req.params.id, 128);
    const action = sanitizeText(req.body?.action, 20) || 'propose';

    if (!isValidDocumentId(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }

    const session = await getFirestoreDoc<SessionDoc>(`sessions/${sessionId}`, idToken);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (!session.participantIds.includes(uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (session.meetingType !== 'offline' || ['rejected', 'cancelled', 'completed'].includes(session.status)) {
      res.status(400).json({ error: 'Location coordination applies only to active offline sessions.' });
      return;
    }

    const ex = await getFirestoreDoc<ExchangeDoc>(`exchanges/${session.exchangeId}`, idToken);
    if (!ex) {
      res.status(404).json({ error: 'Parent exchange not found.' });
      return;
    }
    const isRequester = ex.requesterId === uid;
    const partnerId = session.participantIds.find((p) => p !== uid)!;

    if (action === 'confirm') {
      if (!session.offlineLocation) {
        res.status(400).json({ error: 'No meeting destination has been proposed yet.' });
        return;
      }
      const updatedLoc = {
        ...session.offlineLocation,
        confirmedByRequester: isRequester ? true : session.offlineLocation.confirmedByRequester,
        confirmedByRecipient: !isRequester ? true : session.offlineLocation.confirmedByRecipient,
      };
      await updateFirestoreDoc(
        `sessions/${sessionId}`,
        { offlineLocation: updatedLoc, updatedAt: SERVER_TIMESTAMP_SENTINEL },
        idToken
      );

      const bothConfirmed = updatedLoc.confirmedByRequester && updatedLoc.confirmedByRecipient;
      await notifyPartner({
        idToken,
        recipientId: partnerId,
        senderId: uid,
        type: 'meeting_location_confirmed',
        title: bothConfirmed
          ? `Meetup destination confirmed: ${updatedLoc.name}`
          : `Peer confirmed meetup spot: ${updatedLoc.name}`,
        body: updatedLoc.address,
        sessionId,
      });

      res.json({ id: sessionId, offlineLocation: updatedLoc, bothConfirmed });
      return;
    }

    // Propose or counter-propose a public place
    const name = sanitizeText(req.body?.name, 140);
    const address = sanitizeText(req.body?.address, 300);
    const placeType = sanitizeText(req.body?.placeType, 60) || 'Public Venue';
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);

    if (!name || !address || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid public place name, address, and coordinates are required.' });
      return;
    }

    const nextLoc = {
      name,
      address,
      lat,
      lng,
      placeType,
      proposedBy: uid,
      confirmedByRequester: isRequester,
      confirmedByRecipient: !isRequester,
    };

    await updateFirestoreDoc(
      `sessions/${sessionId}`,
      { offlineLocation: nextLoc, updatedAt: SERVER_TIMESTAMP_SENTINEL },
      idToken
    );

    await notifyPartner({
      idToken,
      recipientId: partnerId,
      senderId: uid,
      type: 'meeting_location_proposed',
      title: `Meetup destination proposed: ${name}`,
      body: `${placeType} · ${address}`,
      sessionId,
    });

    res.json({ id: sessionId, offlineLocation: nextLoc, bothConfirmed: false });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to update meeting location.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function searchPublicPlacesHandler(req: Request, res: Response): Promise<void> {
  try {
    const q = sanitizeText(req.query.q, 140);
    if (q.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 characters to search public places.' });
      return;
    }

    const cacheKey = q.toLowerCase();
    const cached = mapCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      res.json({ places: cached.data, source: 'cache' });
      return;
    }

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '8');
    url.searchParams.set('addressdetails', '1');

    const response = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'SkillSwapPlatform/1.0 (https://github.com/skillswap-edu)',
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      res.status(502).json({ error: 'Geocoding service temporarily unavailable.' });
      return;
    }

    const raw = (await response.json()) as Array<{
      display_name: string;
      name?: string;
      lat: string;
      lon: string;
      type?: string;
      category?: string;
    }>;

    const places = raw.map((item) => ({
      name: item.name || item.display_name.split(',')[0].trim(),
      address: item.display_name,
      lat: Number(item.lat),
      lng: Number(item.lon),
      placeType: item.type || item.category || 'Public Venue',
    }));

    mapCache.set(cacheKey, { ts: Date.now(), data: places });
    res.json({ places, source: 'nominatim' });
  } catch (err) {
    res.status(500).json({
      error: 'Place search failed.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
