import {
  auth,
  db,
  onAuthStateChanged,
  signOut,
  sendEmailVerification,
  collection,
  query,
  where,
  limit,
  onSnapshot,
  doc,
  getDoc,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { apiRequest } from './api.js';
import { showToast, escapeHtml } from './ui.js';

let unreadUnsubscribe = null;

export function setupMobileDrawer() {
  const btn = document.getElementById('mobileMenuBtn');
  const drawer = document.getElementById('mobileDrawer');
  if (btn && drawer) {
    btn.addEventListener('click', () => {
      drawer.classList.toggle('open');
    });
  }
}

export function initProtectedPage(onReady) {
  setupMobileDrawer();

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      const nextUrl = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/login.html?next=${nextUrl}`;
      return;
    }

    // Wire logout buttons
    document.querySelectorAll('[data-action="logout"]').forEach((el) => {
      el.addEventListener('click', async () => {
        if (unreadUnsubscribe) unreadUnsubscribe();
        await signOut(auth);
        window.location.href = '/login.html';
      });
    });

    // Check server identity & admin status
    let me = { uid: user.uid, email: user.email, emailVerified: user.emailVerified, isAdmin: false };
    try {
      me = await apiRequest('/api/me');
    } catch {
      // Fallback to client token state
    }

    // Show Admin links only if verified admin
    document.querySelectorAll('[data-admin-only]').forEach((el) => {
      el.style.display = me.isAdmin ? '' : 'none';
    });

    // Email verification gate banner
    const verifyHost = document.getElementById('verificationBannerHost');
    if (verifyHost && !user.emailVerified) {
      verifyHost.innerHTML = `
        <div class="alert-banner alert-warning" role="status">
          <div>
            <strong>Verify your email address</strong> (${escapeHtml(user.email || '')}) to create profiles, send exchange requests, chat, and schedule sessions.
          </div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn btn-secondary btn-sm" id="resendVerifyBtn">Resend Email</button>
            <button type="button" class="btn btn-primary btn-sm" id="refreshVerifyBtn">I Verified — Refresh</button>
          </div>
        </div>
      `;
      document.getElementById('resendVerifyBtn')?.addEventListener('click', async () => {
        try {
          await sendEmailVerification(user);
          showToast('Verification email sent. Check your inbox.', 'success');
        } catch (err) {
          showToast(err.message || 'Could not send verification email.', 'error');
        }
      });
      document.getElementById('refreshVerifyBtn')?.addEventListener('click', async () => {
        await user.reload();
        await user.getIdToken(true);
        window.location.reload();
      });
    }

    // Check account moderation status
    try {
      const privSnap = await getDoc(doc(db, 'users', user.uid));
      if (privSnap.exists() && privSnap.data().accountStatus !== 'active') {
        const status = privSnap.data().accountStatus;
        if (verifyHost) {
          verifyHost.innerHTML = `
            <div class="alert-banner alert-danger">
              <span><strong>Account ${escapeHtml(status)}:</strong> Your account currently has restricted access. Contact support if you believe this is an error.</span>
            </div>
          `;
        }
      }
    } catch {
      // User document may not exist yet for newly registered accounts
    }

    // Subscribe to unread notifications badge (single-field query avoids composite index errors)
    if (unreadUnsubscribe) unreadUnsubscribe();
    const notifQuery = query(
      collection(db, 'notifications'),
      where('recipientId', '==', user.uid),
      limit(50)
    );
    unreadUnsubscribe = onSnapshot(
      notifQuery,
      (snap) => {
        let count = 0;
        snap.forEach((d) => {
          if (!d.data().read) count++;
        });
        document.querySelectorAll('[data-unread-notif-count]').forEach((badge) => {
          badge.textContent = count > 0 ? String(count) : '';
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'notifications');
      }
    );

    if (typeof onReady === 'function') {
      await onReady(user, me);
    }
  });
}
