import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

describe('SkillSwap Security Rules & Blueprint Static Verification', () => {
  it('enforces rules_version = 2 and global default-deny catch-all', () => {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('match /{document=**}');
    expect(rules).toContain('allow read, write: if false;');
  });

  it('covers every collection declared in firebase-blueprint.json', () => {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));
    const paths = Object.keys(blueprint.firestore);
    expect(paths.length).toBeGreaterThanOrEqual(10);
    for (const p of paths) {
      // Extract collection segment names
      const segments = p.split('/').filter(Boolean).filter((s) => !s.startsWith('{'));
      for (const seg of segments) {
        expect(rules).toContain(seg);
      }
    }
  });

  it('enforces email_verified check, isValidId, affectedKeys().hasOnly(), and request.time', () => {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('isValidId(');
    expect(rules).toContain('affectedKeys().hasOnly(');
    expect(rules).toContain('request.time');
    expect(rules).not.toMatch(/allow\s+(read|list)\s*:\s*if\s+isSignedIn\(\)\s*;/);
  });
});
