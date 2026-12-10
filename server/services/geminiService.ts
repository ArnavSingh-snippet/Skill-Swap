import { GoogleGenAI, Type } from '@google/genai';
import { env } from '../config/env.ts';

const ai = env.geminiApiKey
  ? new GoogleGenAI({
      apiKey: env.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

export interface NormalizedSkillResult {
  raw: string;
  canonical: string;
  category: string;
  relatedTerms: string[];
}

export interface AiMatchExplanation {
  summary: string;
  suggestedNextSkills: string[];
  source: 'gemini' | 'deterministic';
}

const BUILTIN_ALIASES: Record<string, { canonical: string; category: string; related: string[] }> = {
  py: { canonical: 'Python', category: 'Programming & Tech', related: ['Django', 'FastAPI', 'Data Analysis'] },
  python: { canonical: 'Python', category: 'Programming & Tech', related: ['Data Science', 'Scripting', 'Automation'] },
  python3: { canonical: 'Python', category: 'Programming & Tech', related: ['Django', 'Flask', 'Data Science'] },
  'python programming': { canonical: 'Python', category: 'Programming & Tech', related: ['Algorithms', 'Backend Development'] },
  js: { canonical: 'JavaScript', category: 'Programming & Tech', related: ['TypeScript', 'Web Development', 'Node.js'] },
  javascript: { canonical: 'JavaScript', category: 'Programming & Tech', related: ['HTML/CSS', 'DOM APIs', 'Node.js'] },
  es6: { canonical: 'JavaScript', category: 'Programming & Tech', related: ['Async Programming', 'Web APIs'] },
  ts: { canonical: 'TypeScript', category: 'Programming & Tech', related: ['JavaScript', 'Node.js'] },
  typescript: { canonical: 'TypeScript', category: 'Programming & Tech', related: ['JavaScript', 'Backend APIs'] },
  'graphic design': { canonical: 'Graphic Design', category: 'Design & Creative', related: ['Typography', 'Branding', 'Adobe Illustrator'] },
  'graphics design': { canonical: 'Graphic Design', category: 'Design & Creative', related: ['Visual Identity', 'Color Theory'] },
  'graphic designing': { canonical: 'Graphic Design', category: 'Design & Creative', related: ['Figma', 'Layout Design'] },
  'visual design': { canonical: 'Graphic Design', category: 'Design & Creative', related: ['UI/UX Design', 'Brand Identity'] },
  photoshop: { canonical: 'Graphic Design', category: 'Design & Creative', related: ['Photo Retouching', 'Digital Illustration'] },
  illustrator: { canonical: 'Graphic Design', category: 'Design & Creative', related: ['Vector Art', 'Logo Design'] },
  'ui/ux': { canonical: 'UI/UX Design', category: 'Design & Creative', related: ['Figma', 'Wireframing', 'User Research'] },
  'ui/ux design': { canonical: 'UI/UX Design', category: 'Design & Creative', related: ['Prototyping', 'Design Systems'] },
  ux: { canonical: 'UI/UX Design', category: 'Design & Creative', related: ['Usability Testing', 'Information Architecture'] },
  figma: { canonical: 'UI/UX Design', category: 'Design & Creative', related: ['Component Libraries', 'Interactive Prototypes'] },
  sql: { canonical: 'SQL & Databases', category: 'Data & Analytics', related: ['PostgreSQL', 'Data Modeling'] },
  postgresql: { canonical: 'SQL & Databases', category: 'Data & Analytics', related: ['Query Optimization', 'Schema Design'] },
  'data science': { canonical: 'Data Science', category: 'Data & Analytics', related: ['Python', 'Statistics', 'Data Visualization'] },
  ds: { canonical: 'Data Science', category: 'Data & Analytics', related: ['Pandas', 'Machine Learning'] },
  ml: { canonical: 'Machine Learning', category: 'Data & Analytics', related: ['Python', 'Linear Algebra', 'Model Evaluation'] },
  'machine learning': { canonical: 'Machine Learning', category: 'Data & Analytics', related: ['Data Science', 'Neural Networks'] },
  'public speaking': { canonical: 'Public Speaking', category: 'Communication & Business', related: ['Storytelling', 'Slide Design'] },
  photography: { canonical: 'Photography', category: 'Media & Arts', related: ['Lighting', 'Lightroom', 'Composition'] },
  'video editing': { canonical: 'Video Editing', category: 'Media & Arts', related: ['Color Grading', 'Audio Mixing'] },
  spanish: { canonical: 'Spanish', category: 'Languages', related: ['Conversational Practice', 'Grammar'] },
  french: { canonical: 'French', category: 'Languages', related: ['Pronunciation', 'Conversation'] },
  guitar: { canonical: 'Guitar', category: 'Music & Arts', related: ['Music Theory', 'Fingerstyle'] },
  piano: { canonical: 'Piano', category: 'Music & Arts', related: ['Sight Reading', 'Chord Voicings'] },
  seo: { canonical: 'Digital Marketing', category: 'Communication & Business', related: ['Content Strategy', 'Analytics'] },
  'digital marketing': { canonical: 'Digital Marketing', category: 'Communication & Business', related: ['Copywriting', 'SEO'] },
  excel: { canonical: 'Spreadsheets & Excel', category: 'Data & Analytics', related: ['Pivot Tables', 'Financial Modeling'] },
};

export function deterministicNormalizeSkill(rawSkill: string): NormalizedSkillResult {
  const cleaned = rawSkill.trim().replace(/\s+/g, ' ');
  const key = cleaned.toLowerCase();
  const alias = BUILTIN_ALIASES[key];
  if (alias) {
    return {
      raw: cleaned,
      canonical: alias.canonical,
      category: alias.category,
      relatedTerms: alias.related,
    };
  }
  const titleCased = cleaned
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');

  let category = 'General Skills';
  if (/code|program|web|api|react|node|java|c\+\+|rust|cloud|linux|git/i.test(key)) {
    category = 'Programming & Tech';
  } else if (/design|art|draw|paint|sketch|brand|typography|3d|animation/i.test(key)) {
    category = 'Design & Creative';
  } else if (/data|math|stat|excel|analytics|finance|accounting/i.test(key)) {
    category = 'Data & Analytics';
  } else if (/english|spanish|french|german|japanese|mandarin|arabic|hindi|language/i.test(key)) {
    category = 'Languages';
  } else if (/music|guitar|piano|violin|sing|drum|audio/i.test(key)) {
    category = 'Music & Arts';
  } else if (/speak|writing|market|sales|leadership|project|coaching/i.test(key)) {
    category = 'Communication & Business';
  }

  return {
    raw: cleaned,
    canonical: titleCased,
    category,
    relatedTerms: [],
  };
}

export async function normalizeSkillsWithGemini(skills: string[]): Promise<{
  normalized: NormalizedSkillResult[];
  suggestions: string[];
  usedGemini: boolean;
}> {
  const unique = Array.from(new Set(skills.map((s) => s.trim()).filter(Boolean))).slice(0, 20);
  if (unique.length === 0) {
    return { normalized: [], suggestions: [], usedGemini: false };
  }

  const deterministic = unique.map(deterministicNormalizeSkill);
  if (!ai) {
    const suggestions = Array.from(
      new Set(deterministic.flatMap((d) => d.relatedTerms))
    ).slice(0, 5);
    return { normalized: deterministic, suggestions, usedGemini: false };
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Normalize these user skill labels, resolve common abbreviations or synonyms to standard skill names, assign a clean category (one of: Programming & Tech, Design & Creative, Data & Analytics, Languages, Music & Arts, Communication & Business, General Skills), and suggest up to 4 complementary skills.\nSkills: ${JSON.stringify(unique)}`,
      config: {
        systemInstruction:
          'Return concise, accurate canonical skill names. Do not invent user skills; only normalize the provided list.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            skills: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  raw: { type: Type.STRING },
                  canonical: { type: Type.STRING },
                  category: { type: Type.STRING },
                  relatedTerms: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['raw', 'canonical', 'category', 'relatedTerms'],
              },
            },
            suggestions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['skills', 'suggestions'],
        },
      },
    });

    const parsed = JSON.parse((response.text || '{}').trim()) as {
      skills?: NormalizedSkillResult[];
      suggestions?: string[];
    };

    if (!Array.isArray(parsed.skills) || parsed.skills.length === 0) {
      throw new Error('Empty Gemini normalization output');
    }

    return {
      normalized: parsed.skills.slice(0, 20),
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 5) : [],
      usedGemini: true,
    };
  } catch (err) {
    console.warn('[Gemini Skill Normalization fallback]', err instanceof Error ? err.message : err);
    const suggestions = Array.from(
      new Set(deterministic.flatMap((d) => d.relatedTerms))
    ).slice(0, 5);
    return { normalized: deterministic, suggestions, usedGemini: false };
  }
}

export async function generateMatchExplanationWithGemini(params: {
  userAName: string;
  userBName: string;
  aTeachesB: string[];
  bTeachesA: string[];
  matchType: 'mutual' | 'potential';
  score: number;
  meetingPreferenceMatch: string;
}): Promise<AiMatchExplanation> {
  const deterministicSummary =
    params.matchType === 'mutual'
      ? `Confirmed mutual exchange: you can teach ${params.aTeachesB.join(', ')} while ${params.userBName} teaches ${params.bTeachesA.join(', ')} (${params.meetingPreferenceMatch}).`
      : params.aTeachesB.length > 0
      ? `Potential one-way connection: you can teach ${params.aTeachesB.join(', ')} to ${params.userBName}, though they do not currently list a skill you want to learn.`
      : `Potential one-way connection: ${params.userBName} can teach ${params.bTeachesA.join(', ')}, though they are not currently seeking one of your listed teaching skills.`;

  if (!ai) {
    return {
      summary: deterministicSummary,
      suggestedNextSkills: [],
      source: 'deterministic',
    };
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Write a crisp 1-2 sentence explanation for a SkillSwap match based ONLY on these verified facts (do not invent any skills):
Match type: ${params.matchType}
Compatibility score: ${params.score}/100
User A (${params.userAName}) teaches User B: ${params.aTeachesB.join(', ') || 'None'}
User B (${params.userBName}) teaches User A: ${params.bTeachesA.join(', ') || 'None'}
Meeting compatibility: ${params.meetingPreferenceMatch}`,
      config: {
        systemInstruction:
          'Be warm, concrete, and strictly grounded in the supplied skill facts. Max 45 words for summary.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            suggestedNextSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['summary', 'suggestedNextSkills'],
        },
      },
    });

    const parsed = JSON.parse((response.text || '{}').trim()) as {
      summary?: string;
      suggestedNextSkills?: string[];
    };
    if (parsed.summary && parsed.summary.trim().length > 10) {
      return {
        summary: parsed.summary.trim().slice(0, 400),
        suggestedNextSkills: Array.isArray(parsed.suggestedNextSkills)
          ? parsed.suggestedNextSkills.slice(0, 3)
          : [],
        source: 'gemini',
      };
    }
    throw new Error('Invalid explanation payload');
  } catch {
    return {
      summary: deterministicSummary,
      suggestedNextSkills: [],
      source: 'deterministic',
    };
  }
}
