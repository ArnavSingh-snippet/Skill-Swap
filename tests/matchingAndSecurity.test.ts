import { describe, it, expect } from 'vitest';
import { evaluateCandidateMatches, PeerProfile } from '../server/services/matchingEngine.ts';
import { deterministicNormalizeSkill } from '../server/services/geminiService.ts';
import { buildJitsiAccess, generateUnpredictableRoomId } from '../server/services/jitsiService.ts';
import { createApp } from '../server/app.ts';

describe('SkillSwap Hybrid Matching & Security Verification', () => {
  const accountA: PeerProfile = {
    uid: 'user_account_a',
    displayName: 'Account A',
    generalLocation: 'Austin, TX',
    availability: 'Weekday evenings and weekends',
    meetingPreference: 'both',
    teachSkills: [{ name: 'py', category: 'Programming & Tech', proficiency: 'Expert' }],
    learnSkills: [{ name: 'Graphic Design', category: 'Design & Creative', proficiency: 'Beginner' }],
  };

  const accountB: PeerProfile = {
    uid: 'user_account_b',
    displayName: 'Account B',
    generalLocation: 'Austin, TX',
    availability: 'Weekends',
    meetingPreference: 'both',
    teachSkills: [{ name: 'Graphic Design', category: 'Design & Creative', proficiency: 'Advanced' }],
    learnSkills: [{ name: 'Python', category: 'Programming & Tech', proficiency: 'Beginner' }],
  };

  const accountC: PeerProfile = {
    uid: 'user_account_c',
    displayName: 'Account C',
    generalLocation: 'Boston, MA',
    availability: 'Mornings',
    meetingPreference: 'online',
    teachSkills: [{ name: 'Spanish', category: 'Languages', proficiency: 'Expert' }],
    learnSkills: [{ name: 'Python', category: 'Programming & Tech', proficiency: 'Beginner' }],
  };

  it('normalizes abbreviations deterministically when Gemini is offline', () => {
    const py = deterministicNormalizeSkill('py');
    expect(py.canonical).toBe('Python');
    expect(py.category).toBe('Programming & Tech');

    const gd = deterministicNormalizeSkill('graphic designing');
    expect(gd.canonical).toBe('Graphic Design');
  });

  it('confirms mutual match between Account A (Python -> Graphic Design) and Account B (Graphic Design -> Python)', async () => {
    const results = await evaluateCandidateMatches(accountA, [accountB, accountC], {
      enrichTopWithGemini: false,
    });

    const matchB = results.find((r) => r.peer.uid === 'user_account_b');
    expect(matchB).toBeDefined();
    expect(matchB!.matchType).toBe('mutual');
    expect(matchB!.isConfirmedMutual).toBe(true);
    expect(matchB!.aTeachesToB.length).toBe(1);
    expect(matchB!.bTeachesToA.length).toBe(1);
    expect(matchB!.compatibilityScore).toBeGreaterThanOrEqual(80);
    expect(matchB!.scoreBreakdown.skillCompatibility).toBeLessThanOrEqual(50);
    expect(matchB!.scoreBreakdown.proficiency).toBeLessThanOrEqual(15);
    expect(matchB!.scoreBreakdown.availability).toBeLessThanOrEqual(15);
    expect(matchB!.scoreBreakdown.location).toBeLessThanOrEqual(10);
    expect(matchB!.scoreBreakdown.meetingPreference).toBeLessThanOrEqual(10);

    const matchC = results.find((r) => r.peer.uid === 'user_account_c');
    expect(matchC).toBeDefined();
    expect(matchC!.matchType).toBe('potential');
    expect(matchC!.isConfirmedMutual).toBe(false);
  });

  it('generates unpredictable Jitsi room identifiers and transparent security notice', () => {
    const r1 = generateUnpredictableRoomId('sess_123');
    const r2 = generateUnpredictableRoomId('sess_123');
    expect(r1).not.toBe(r2);
    expect(r1.length).toBeGreaterThan(30);

    const access = buildJitsiAccess({
      roomName: r1,
      userId: 'user_account_a',
      displayName: 'Account A',
      email: 'a@example.com',
    });
    expect(access.roomName).toBe(r1);
    expect(access.securityNotice).toContain('meet.jit.si');
  });

  it('rejects unauthenticated requests and NoSQL operator injection on Express routes', async () => {
    const app = createApp();
    const server = app.listen(0);
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const health = await fetch(`${base}/api/health`).then((r) => r.json());
      expect(health.status).toBe('ok');

      const unauthMe = await fetch(`${base}/api/me`);
      expect(unauthMe.status).toBe(401);

      const unauthAdmin = await fetch(`${base}/api/admin/overview`);
      expect(unauthAdmin.status).toBe(401);

      const unauthExchange = await fetch(`${base}/api/exchanges`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: 'user_b' }),
      });
      expect(unauthExchange.status).toBe(401);

      const forgedToken = await fetch(`${base}/api/matching/discover`, {
        headers: { Authorization: 'Bearer forged.invalid.token' },
      });
      expect(forgedToken.status).toBe(401);

      const nosqlInject = await fetch(`${base}/api/exchanges`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: { $gt: '' } }),
      });
      expect(nosqlInject.status).toBe(400);
    } finally {
      server.close();
    }
  });
});
