# SkillSwap

**Tagline:** *Learn Something. Teach Something. Grow Together.*

SkillSwap is a full-stack peer-to-peer skill exchange platform built strictly with **HTML5, CSS3, Vanilla JavaScript (ES6+), Node.js, Express, Firebase Authentication, Cloud Firestore, Gemini AI (`@google/genai`), Jitsi Meet IFrame API, and Leaflet + OpenStreetMap**.

---

## Architecture & Project Structure

```text
client/                    # Vanilla HTML5, CSS3, ES6+ JS Frontend (Zero frameworks)
  index.html               # Landing page
  login.html               # Login & password reset
  signup.html              # Registration & email verification
  dashboard.html           # Member overview & recommended matches
  explore.html             # Peer discovery, filtering & compatibility scoring
  profile.html             # Profile editor, AI skill normalizer & genuine reviews
  exchanges.html           # Pending/accepted/completed exchanges & reviews
  messages.html            # Real-time 1-to-1 Firestore chat
  sessions.html            # Session scheduling, Jitsi video & Leaflet OSM meetup map
  notifications.html       # Real-time notifications feed
  settings.html            # Privacy, meeting preferences & password management
  admin.html               # Protected admin console & audit log
  css/styles.css
  js/*.js
server/                    # Node.js + Express Backend
  config/                  # Environment & Firebase Admin ID token verification
  controllers/             # Matching, exchanges, sessions, reviews, admin logic
  middleware/              # Auth, verified email, admin RBAC, rate limiting, sanitization
  routes/apiRoutes.ts      # REST endpoints
  services/                # Gemini AI, deterministic matcher, Firestore REST, Jitsi
  utils/sanitize.ts
  app.ts
server.ts                  # Server entry point (port 3000)
firestore.rules            # Hardened Eight-Pillar Firestore security rules
firebase-blueprint.json    # Firestore entity & path schema
```

---

## Firebase & Authentication Setup

1. **Firebase Project**: Provisioned via AI Studio (`firebase-applet-config.json` in project root).
2. **Enable Email/Password Sign-In**:
   - Google Sign-In is enabled automatically during provisioning.
   - To enable Email/Password registration, login, verification, and password reset, open the [Firebase Console](https://console.firebase.google.com/) for your project (`pure-handbook-g6vp2`), navigate to **Authentication → Sign-in method → Add new provider → Email/Password**, and enable it.
3. **Security Rules**:
   - `firestore.rules` enforces PII isolation (`/users/{uid}` vs `/public_profiles/{uid}`), verified email checks, strict participant scoping on `/exchanges`, `/messages`, `/sessions`, `/notifications`, `/reviews`, and admin RBAC (`rs7140621@gmail.com` or `/admins/{uid}`).

---

## Environment Variables (`.env`)

See `.env.example`:
- `GEMINI_API_KEY`: Server-side Gemini API key (`@google/genai`). Never exposed to browser code.
- `PORT`: Server port (`3000`).
- `APP_URL`: Public URL of the deployed service.
- `INITIAL_ADMIN_EMAIL`: Verified email granted bootstrap admin access.
- `JITSI_DOMAIN` / `JITSI_APP_ID` / `JITSI_JWT_SECRET` *(optional)*: By default, SkillSwap uses `meet.jit.si` with high-entropy 128-bit room IDs and discloses transparently that public `meet.jit.si` rooms do not enforce server JWT room locks. For private JWT-authenticated Jitsi rooms, configure a JaaS (`8x8.vc`) or self-hosted Jitsi Prosody instance with `JITSI_DOMAIN`, `JITSI_APP_ID`, and `JITSI_JWT_SECRET`.

---

## Running & Testing Locally

```bash
npm install
npm run lint       # TypeScript type-check + ESLint @firebase/eslint-plugin-security-rules
npm test           # Vitest security rules, mutual matching & Express API tests
npm run build      # Verifies build and packages dist/
npm run dev        # Runs Express server on http://0.0.0.0:3000
```
