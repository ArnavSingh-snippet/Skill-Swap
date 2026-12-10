import crypto from 'node:crypto';
import { env } from '../config/env.ts';

export interface JitsiRoomAccess {
  domain: string;
  roomName: string;
  jwt: string | null;
  isSecuredDeployment: boolean;
  securityNotice: string;
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export function generateUnpredictableRoomId(sessionId: string): string {
  const cleanSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  const randomEntropy = crypto.randomBytes(16).toString('hex');
  return `skillswap-${cleanSession}-${randomEntropy}`;
}

export function buildJitsiAccess(params: {
  roomName: string;
  userId: string;
  displayName: string;
  email: string;
}): JitsiRoomAccess {
  const domain = env.jitsiDomain || 'meet.jit.si';
  const hasJwtConfig = Boolean(env.jitsiAppId && env.jitsiJwtSecret);

  if (hasJwtConfig) {
    const now = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = base64Url(
      JSON.stringify({
        aud: 'jitsi',
        iss: env.jitsiAppId,
        sub: domain,
        room: params.roomName,
        exp: now + 60 * 60 * 2,
        nbf: now - 10,
        context: {
          user: {
            id: params.userId,
            name: params.displayName,
            email: params.email,
            moderator: true,
          },
        },
      })
    );
    const signature = base64Url(
      crypto
        .createHmac('sha256', env.jitsiJwtSecret)
        .update(`${header}.${payload}`)
        .digest()
    );

    return {
      domain,
      roomName: params.roomName,
      jwt: `${header}.${payload}.${signature}`,
      isSecuredDeployment: true,
      securityNotice:
        'Authenticated Jitsi JWT room access enabled for verified exchange participants.',
    };
  }

  return {
    domain,
    roomName: params.roomName,
    jwt: null,
    isSecuredDeployment: false,
    securityNotice:
      'Using meet.jit.si with a 128-bit unpredictable room ID. Public meet.jit.si rooms are not access-locked by server JWTs unless you configure JITSI_DOMAIN, JITSI_APP_ID, and JITSI_JWT_SECRET (e.g., JaaS or self-hosted Jitsi with Prosody token auth). Enable the Jitsi Lobby or a room passcode inside the meeting controls for added privacy.',
  };
}
