import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');

// 1. Type-check backend TypeScript
execSync('npx tsc --noEmit', { stdio: 'inherit' });

// 2. Copy static client and assets into dist/ for production verification
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const clientSrc = path.join(rootDir, 'client');
if (fs.existsSync(clientSrc)) {
  fs.cpSync(clientSrc, path.join(distDir, 'client'), { recursive: true });
}

const assetsSrc = path.join(rootDir, 'src', 'assets');
if (fs.existsSync(assetsSrc)) {
  fs.cpSync(assetsSrc, path.join(distDir, 'src', 'assets'), { recursive: true });
}

console.log('SkillSwap build verification completed cleanly.');
