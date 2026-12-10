import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';

dotenv.config();

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
if (!fs.existsSync(configPath)) {
  throw new Error('Missing firebase-applet-config.json in workspace root.');
}

export const firebaseConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(configPath, 'utf8')
);

export const env = {
  port: Number(process.env.PORT || 3000),
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  jitsiDomain: process.env.JITSI_DOMAIN || 'meet.jit.si',
  jitsiAppId: process.env.JITSI_APP_ID || '',
  jitsiJwtSecret: process.env.JITSI_JWT_SECRET || '',
  initialAdminEmail: (process.env.INITIAL_ADMIN_EMAIL || 'rs7140621@gmail.com').toLowerCase(),
};
