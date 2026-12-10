import {
  deterministicNormalizeSkill,
  generateMatchExplanationWithGemini,
  normalizeSkillsWithGemini,
} from './geminiService.ts';

export interface SkillItem {
  name: string;
  category: string;
  proficiency: 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert';
}

export interface PeerProfile {
  uid: string;
  displayName: string;
  photoURL?: string;
  bio?: string;
  generalLocation?: string;
  availability?: string;
  meetingPreference: 'online' | 'offline' | 'both';
  teachSkills: SkillItem[];
  learnSkills: SkillItem[];
  teachSkillNames?: string[];
  learnSkillNames?: string[];
  ratingAvg?: number;
  ratingCount?: number;
  completedExchangesCount?: number;
  accountStatus?: string;
}

export interface VerifiedMatchResult {
  peer: PeerProfile;
  matchType: 'mutual' | 'potential' | 'none';
  isConfirmedMutual: boolean;
  aTeachesToB: Array<{ teachSkill: string; learnSkill: string; proficiency: string }>;
  bTeachesToA: Array<{ teachSkill: string; learnSkill: string; proficiency: string }>;
  compatibilityScore: number;
  scoreBreakdown: {
    skillCompatibility: number;   // max 50
    proficiency: number;          // max 15
    availability: number;         // max 15
    location: number;             // max 10
    meetingPreference: number;    // max 10
  };
  explanation: string;
  explanationSource: 'gemini' | 'deterministic';
  suggestedSkills: string[];
}

const PROFICIENCY_WEIGHTS: Record<string, number> = {
  Expert: 15,
  Advanced: 13,
  Intermediate: 10,
  Beginner: 7,
};

function canonicalizeMap(skills: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of skills) {
    const norm = deterministicNormalizeSkill(raw);
    map.set(raw.toLowerCase(), norm.canonical.toLowerCase());
  }
  return map;
}

function tokenizeAvailability(avail = ''): Set<string> {
  const tokens = avail
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  return new Set(tokens);
}

function computeAvailabilityScore(aAvail = '', bAvail = ''): number {
  const aLow = aAvail.toLowerCase();
  const bLow = bAvail.toLowerCase();
  if (!aLow || !bLow) return 8;
  if (aLow.includes('flexible') || bLow.includes('flexible') || aLow.includes('anytime') || bLow.includes('anytime')) {
    return 15;
  }
  const tokensA = tokenizeAvailability(aLow);
  const tokensB = tokenizeAvailability(bLow);
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  if (overlap >= 2) return 15;
  if (overlap === 1) return 11;
  return 6;
}

function computeMeetingPreferenceScore(
  aPref: PeerProfile['meetingPreference'],
  bPref: PeerProfile['meetingPreference']
): { score: number; label: string } {
  if (aPref === bPref) {
    return { score: 10, label: `Both prefer ${aPref} sessions` };
  }
  if (aPref === 'both' || bPref === 'both') {
    const shared = aPref === 'both' ? bPref : aPref;
    return { score: 9, label: `Compatible for ${shared} sessions` };
  }
  return { score: 0, label: `Meeting preference mismatch (${aPref} vs ${bPref})` };
}

function computeLocationScore(
  aLoc = '',
  bLoc = '',
  aPref: PeerProfile['meetingPreference'],
  bPref: PeerProfile['meetingPreference']
): number {
  if (aPref === 'online' && bPref === 'online') return 10;
  const al = aLoc.trim().toLowerCase();
  const bl = bLoc.trim().toLowerCase();
  if (!al || !bl) return aPref === 'offline' || bPref === 'offline' ? 4 : 8;
  if (al === bl) return 10;
  const aParts = al.split(/[\s,]+/).filter((w) => w.length > 2);
  const bParts = new Set(bl.split(/[\s,]+/).filter((w) => w.length > 2));
  const sharedPart = aParts.some((p) => bParts.has(p));
  if (sharedPart) return 9;
  if (aPref === 'both' || bPref === 'both') return 7;
  return 3;
}

export async function evaluateCandidateMatches(
  currentUser: PeerProfile,
  candidates: PeerProfile[],
  options: { enrichTopWithGemini?: boolean } = {}
): Promise<VerifiedMatchResult[]> {
  // Collect all skill strings so Gemini can normalize unknown abbreviations in batch
  const allSkillStrings = new Set<string>();
  for (const s of [...currentUser.teachSkills, ...currentUser.learnSkills]) {
    allSkillStrings.add(s.name);
  }
  for (const c of candidates) {
    for (const s of [...(c.teachSkills || []), ...(c.learnSkills || [])]) {
      allSkillStrings.add(s.name);
    }
  }

  const canonicalLookup = canonicalizeMap(Array.from(allSkillStrings));
  if (options.enrichTopWithGemini && allSkillStrings.size > 0 && allSkillStrings.size <= 40) {
    try {
      const { normalized } = await normalizeSkillsWithGemini(Array.from(allSkillStrings));
      for (const item of normalized) {
        if (item.raw && item.canonical) {
          canonicalLookup.set(item.raw.toLowerCase(), item.canonical.toLowerCase());
        }
      }
    } catch {
      // Deterministic map already populated
    }
  }

  const getCanonical = (name: string) =>
    canonicalLookup.get(name.toLowerCase()) || deterministicNormalizeSkill(name).canonical.toLowerCase();

  const evaluated: VerifiedMatchResult[] = [];

  for (const peer of candidates) {
    if (peer.uid === currentUser.uid) continue;

    // 1. Check Condition 1: User A can teach something User B wants to learn
    const aTeachesToB: VerifiedMatchResult['aTeachesToB'] = [];
    for (const aTeach of currentUser.teachSkills || []) {
      const aCanon = getCanonical(aTeach.name);
      for (const bLearn of peer.learnSkills || []) {
        const bCanon = getCanonical(bLearn.name);
        if (aCanon === bCanon) {
          aTeachesToB.push({
            teachSkill: aTeach.name,
            learnSkill: bLearn.name,
            proficiency: aTeach.proficiency,
          });
        }
      }
    }

    // 2. Check Condition 2: User B can teach something User A wants to learn
    const bTeachesToA: VerifiedMatchResult['bTeachesToA'] = [];
    for (const bTeach of peer.teachSkills || []) {
      const bCanon = getCanonical(bTeach.name);
      for (const aLearn of currentUser.learnSkills || []) {
        const aCanon = getCanonical(aLearn.name);
        if (bCanon === aCanon) {
          bTeachesToA.push({
            teachSkill: bTeach.name,
            learnSkill: aLearn.name,
            proficiency: bTeach.proficiency,
          });
        }
      }
    }

    const hasAtoB = aTeachesToB.length > 0;
    const hasBtoA = bTeachesToA.length > 0;

    let matchType: VerifiedMatchResult['matchType'] = 'none';
    if (hasAtoB && hasBtoA) {
      matchType = 'mutual';
    } else if (hasAtoB || hasBtoA) {
      matchType = 'potential';
    }

    // Score strictly according to 50 / 15 / 15 / 10 / 10 formula
    let skillCompatibility = 0;
    if (matchType === 'mutual') {
      const pairCount = Math.min(aTeachesToB.length, bTeachesToA.length);
      skillCompatibility = Math.min(50, 42 + (pairCount - 1) * 4 + (aTeachesToB.length + bTeachesToA.length > 2 ? 4 : 0));
    } else if (matchType === 'potential') {
      skillCompatibility = 22;
    }

    let proficiency = 7;
    const relevantTeaching = [...aTeachesToB, ...bTeachesToA];
    if (relevantTeaching.length > 0) {
      const total = relevantTeaching.reduce(
        (acc, item) => acc + (PROFICIENCY_WEIGHTS[item.proficiency] ?? 10),
        0
      );
      proficiency = Math.round(total / relevantTeaching.length);
    }

    const availability = computeAvailabilityScore(currentUser.availability, peer.availability);
    const location = computeLocationScore(
      currentUser.generalLocation,
      peer.generalLocation,
      currentUser.meetingPreference,
      peer.meetingPreference
    );
    const pref = computeMeetingPreferenceScore(currentUser.meetingPreference, peer.meetingPreference);

    const compatibilityScore = Math.min(
      100,
      Math.round(skillCompatibility + proficiency + availability + location + pref.score)
    );

    const deterministicExplanation =
      matchType === 'mutual'
        ? `Confirmed mutual match: you teach ${aTeachesToB.map((x) => x.teachSkill).join(', ')} and ${peer.displayName} teaches ${bTeachesToA.map((x) => x.teachSkill).join(', ')}. ${pref.label}.`
        : matchType === 'potential'
        ? hasAtoB
          ? `Potential one-way connection: you can teach ${aTeachesToB.map((x) => x.teachSkill).join(', ')}, though ${peer.displayName} does not yet offer a skill on your learning list.`
          : `Potential one-way connection: ${peer.displayName} teaches ${bTeachesToA.map((x) => x.teachSkill).join(', ')}, though your teaching skills do not match their current learning list.`
        : `No direct skill swap overlap yet. ${pref.label}.`;

    evaluated.push({
      peer,
      matchType,
      isConfirmedMutual: matchType === 'mutual',
      aTeachesToB,
      bTeachesToA,
      compatibilityScore,
      scoreBreakdown: {
        skillCompatibility,
        proficiency,
        availability,
        location,
        meetingPreference: pref.score,
      },
      explanation: deterministicExplanation,
      explanationSource: 'deterministic',
      suggestedSkills: [],
    });
  }

  // Sort: mutual first, then potential, then by compatibilityScore descending
  evaluated.sort((a, b) => {
    const rank = { mutual: 2, potential: 1, none: 0 };
    if (rank[b.matchType] !== rank[a.matchType]) {
      return rank[b.matchType] - rank[a.matchType];
    }
    return b.compatibilityScore - a.compatibilityScore;
  });

  // Enrich top 5 confirmed/potential matches with Gemini explanations if enabled
  if (options.enrichTopWithGemini) {
    const topMatches = evaluated.filter((m) => m.matchType !== 'none').slice(0, 5);
    await Promise.all(
      topMatches.map(async (m) => {
        const pref = computeMeetingPreferenceScore(
          currentUser.meetingPreference,
          m.peer.meetingPreference
        );
        const aiExp = await generateMatchExplanationWithGemini({
          userAName: currentUser.displayName,
          userBName: m.peer.displayName,
          aTeachesB: m.aTeachesToB.map((x) => `${x.teachSkill} (${x.proficiency})`),
          bTeachesA: m.bTeachesToA.map((x) => `${x.teachSkill} (${x.proficiency})`),
          matchType: m.matchType === 'mutual' ? 'mutual' : 'potential',
          score: m.compatibilityScore,
          meetingPreferenceMatch: pref.label,
        });
        m.explanation = aiExp.summary;
        m.explanationSource = aiExp.source;
        m.suggestedSkills = aiExp.suggestedNextSkills;
      })
    );
  }

  return evaluated;
}
