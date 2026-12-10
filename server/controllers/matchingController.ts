import type { Request, Response } from 'express';
import { queryFirestore, getFirestoreDoc } from '../services/firestoreRest.ts';
import { normalizeSkillsWithGemini } from '../services/geminiService.ts';
import { evaluateCandidateMatches, PeerProfile } from '../services/matchingEngine.ts';
import { sanitizeText } from '../utils/sanitize.ts';

export async function normalizeSkillsHandler(req: Request, res: Response): Promise<void> {
  try {
    const rawList = Array.isArray(req.body?.skills) ? req.body.skills : [];
    const cleaned = rawList
      .map((s: unknown) => sanitizeText(s, 80))
      .filter((s: string) => s.length > 0)
      .slice(0, 20);

    const result = await normalizeSkillsWithGemini(cleaned);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: 'Failed to normalize skills.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function discoverMatchesHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;

    const myProfile = await getFirestoreDoc<PeerProfile>(`public_profiles/${uid}`, idToken);
    if (!myProfile) {
      res.status(200).json({
        needsProfile: true,
        matches: [],
        message: 'Complete your teaching and learning profile to unlock personalized mutual matches.',
      });
      return;
    }

    const activePeers = await queryFirestore<PeerProfile>('public_profiles', idToken, {
      filters: [{ field: 'accountStatus', op: 'EQUAL', value: 'active' }],
      limit: 80,
    });

    const q = sanitizeText(req.query.q, 80).toLowerCase();
    const category = sanitizeText(req.query.category, 50).toLowerCase();
    const proficiency = sanitizeText(req.query.proficiency, 30).toLowerCase();
    const locationFilter = sanitizeText(req.query.location, 80).toLowerCase();
    const availabilityFilter = sanitizeText(req.query.availability, 80).toLowerCase();
    const meetingPref = sanitizeText(req.query.meetingPreference, 20).toLowerCase();
    const matchTypeFilter = sanitizeText(req.query.matchType, 20).toLowerCase();

    const filteredCandidates = activePeers.filter((p) => {
      if (p.uid === uid) return false;
      if (q) {
        const haystack = [
          p.displayName,
          p.bio || '',
          p.generalLocation || '',
          ...(p.teachSkills || []).map((s) => `${s.name} ${s.category}`),
          ...(p.learnSkills || []).map((s) => `${s.name} ${s.category}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (category && category !== 'all') {
        const hasCat = (p.teachSkills || []).some(
          (s) => (s.category || '').toLowerCase() === category
        );
        if (!hasCat) return false;
      }
      if (proficiency && proficiency !== 'all') {
        const hasProf = (p.teachSkills || []).some(
          (s) => (s.proficiency || '').toLowerCase() === proficiency
        );
        if (!hasProf) return false;
      }
      if (locationFilter) {
        if (!(p.generalLocation || '').toLowerCase().includes(locationFilter)) return false;
      }
      if (availabilityFilter) {
        if (!(p.availability || '').toLowerCase().includes(availabilityFilter)) return false;
      }
      if (meetingPref && meetingPref !== 'all') {
        if (p.meetingPreference !== meetingPref && p.meetingPreference !== 'both') return false;
      }
      return true;
    });

    const useAi = req.query.ai !== 'false';
    let evaluated = await evaluateCandidateMatches(myProfile, filteredCandidates, {
      enrichTopWithGemini: useAi,
    });

    if (matchTypeFilter === 'mutual') {
      evaluated = evaluated.filter((m) => m.matchType === 'mutual');
    } else if (matchTypeFilter === 'potential') {
      evaluated = evaluated.filter((m) => m.matchType === 'potential');
    }

    res.json({
      needsProfile: false,
      myUid: uid,
      totalEvaluated: evaluated.length,
      mutualCount: evaluated.filter((m) => m.matchType === 'mutual').length,
      potentialCount: evaluated.filter((m) => m.matchType === 'potential').length,
      matches: evaluated,
    });
  } catch (err) {
    res.status(500).json({
      error: 'Failed to discover skill matches.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}

export async function verifySingleMatchHandler(req: Request, res: Response): Promise<void> {
  try {
    const uid = req.user!.uid;
    const idToken = req.user!.idToken;
    const targetUid = sanitizeText(req.body?.targetUid, 128);

    if (!targetUid || targetUid === uid) {
      res.status(400).json({ error: 'Valid target peer ID is required.' });
      return;
    }

    const [myProfile, peerProfile] = await Promise.all([
      getFirestoreDoc<PeerProfile>(`public_profiles/${uid}`, idToken),
      getFirestoreDoc<PeerProfile>(`public_profiles/${targetUid}`, idToken),
    ]);

    if (!myProfile || !peerProfile) {
      res.status(404).json({ error: 'Both user profiles must exist to verify match compatibility.' });
      return;
    }

    const [result] = await evaluateCandidateMatches(myProfile, [peerProfile], {
      enrichTopWithGemini: true,
    });

    res.json({ match: result });
  } catch (err) {
    res.status(500).json({
      error: 'Match verification failed.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
