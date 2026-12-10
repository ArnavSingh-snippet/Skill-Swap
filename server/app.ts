import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'node:path';
import { firebaseConfig } from './config/env.ts';
import apiRoutes from './routes/apiRoutes.ts';
import { errorHandler, sanitizeBodyMiddleware } from './middleware/errorHandler.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers compatible with AI Studio iframe, Firebase Auth popups, Jitsi, and Leaflet/OSM
  app.use(
    helmet({
      frameguard: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': [
            "'self'",
            "'unsafe-inline'",
            'https://www.gstatic.com',
            'https://apis.google.com',
            'https://meet.jit.si',
            'https://unpkg.com',
          ],
          'style-src': [
            "'self'",
            "'unsafe-inline'",
            'https://fonts.googleapis.com',
            'https://unpkg.com',
          ],
          'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
          'img-src': [
            "'self'",
            'data:',
            'blob:',
            'https://*.tile.openstreetmap.org',
            'https://tile.openstreetmap.org',
            'https://unpkg.com',
            'https://lh3.googleusercontent.com',
          ],
          'connect-src': [
            "'self'",
            'https://*.googleapis.com',
            'https://*.firebaseio.com',
            'https://*.firebaseapp.com',
            'https://apis.google.com',
            'wss://*.firebaseio.com',
            'https://identitytoolkit.googleapis.com',
            'https://securetoken.googleapis.com',
            'https://firestore.googleapis.com',
            'https://www.gstatic.com',
            'https://meet.jit.si',
            'https://nominatim.openstreetmap.org',
            'https://*.tile.openstreetmap.org',
          ],
          'frame-src': [
            "'self'",
            'https://*.firebaseapp.com',
            'https://accounts.google.com',
            'https://meet.jit.si',
          ],
          'frame-ancestors': null,
          'upgrade-insecure-requests': null,
        },
      },
    })
  );

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '256kb' }));
  app.use(sanitizeBodyMiddleware);

  // Prevent browser 404 console errors for /favicon.ico
  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  // Expose ONLY public Firebase client config (never secrets)
  app.get('/firebase-applet-config.json', (_req, res) => {
    res.json({
      projectId: firebaseConfig.projectId,
      appId: firebaseConfig.appId,
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
    });
  });

  // Backend REST API
  app.use('/api', apiRoutes);

  // Generated image assets
  const rootDir = process.cwd();
  app.use('/src/assets', express.static(path.join(rootDir, 'src', 'assets')));

  // Vanilla HTML5 / CSS3 / JS static frontend
  const clientDir = path.join(rootDir, 'client');
  app.use(express.static(clientDir, { extensions: ['html'] }));

  app.get('/', (_req, res) => {
    res.sendFile(path.join(clientDir, 'index.html'));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(errorHandler);
  return app;
}
