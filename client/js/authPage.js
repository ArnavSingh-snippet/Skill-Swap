import {
  auth,
  db,
  googleProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from './firebaseClient.js';
import { escapeHtml } from './ui.js';

const alertHost = document.getElementById('authAlertHost');

function showAlert(message, type = 'danger') {
  if (!alertHost) return;
  alertHost.innerHTML = `<div class="alert-banner alert-${type}"><span>${escapeHtml(message)}</span></div>`;
}

function formatAuthError(err, fallback) {
  const code = err?.code || '';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet in Firebase Authentication. Use Google Sign-In or enable Email/Password under Firebase Console -> Authentication -> Sign-in method.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `This domain (${window.location.hostname}) is not allowlisted in Firebase Authentication -> Settings -> Authorized domains.`;
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Try logging in instead.';
  }
  return err?.message || fallback;
}

function getRedirectTarget() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) {
    return next;
  }
  return '/dashboard.html';
}

async function ensurePrivateAccountRecord(user, fallbackName) {
  if (!user.emailVerified) return;
  const userRef = doc(db, 'users', user.uid);
  const existing = await getDoc(userRef);
  if (!existing.exists()) {
    await setDoc(userRef, {
      uid: user.uid,
      email: user.email || '',
      displayName: (user.displayName || fallbackName || 'SkillSwap Member').slice(0, 80),
      role: 'user',
      accountStatus: 'active',
      privacyShowCity: true,
      privacyAllowDirectRequests: true,
      meetingPreference: 'both',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

onAuthStateChanged(auth, async (user) => {
  if (user && user.emailVerified) {
    try {
      await ensurePrivateAccountRecord(user);
    } catch {
      // Non-fatal
    }
    window.location.href = getRedirectTarget();
  }
});

// Google Sign-In
document.getElementById('googleSignInBtn')?.addEventListener('click', async () => {
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    await ensurePrivateAccountRecord(cred.user);
    window.location.href = getRedirectTarget();
  } catch (err) {
    showAlert(formatAuthError(err, 'Google sign-in failed.'));
  }
});

// Email/Password Login
const loginForm = document.getElementById('loginForm');
if (loginForm) {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    if (!email || !password) {
      showAlert('Please enter both email and password.');
      return;
    }
    const btn = document.getElementById('loginSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      if (!cred.user.emailVerified) {
        showAlert('Your email is not verified yet. Redirecting to dashboard where you can resend your verification email.', 'warning');
        setTimeout(() => {
          window.location.href = getRedirectTarget();
        }, 1200);
        return;
      }
      await ensurePrivateAccountRecord(cred.user);
      window.location.href = getRedirectTarget();
    } catch (err) {
      showAlert(formatAuthError(err, 'Invalid email or password.'));
      btn.disabled = false;
      btn.textContent = 'Log In';
    }
  });
}

// Forgot Password Toggle & Submit
const forgotPanel = document.getElementById('forgotPasswordPanel');
document.getElementById('openForgotBtn')?.addEventListener('click', () => {
  if (forgotPanel) forgotPanel.style.display = 'block';
});
document.getElementById('cancelForgotBtn')?.addEventListener('click', () => {
  if (forgotPanel) forgotPanel.style.display = 'none';
});
document.getElementById('forgotForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('resetEmail').value.trim();
  if (!email) {
    showAlert('Enter your email address to reset your password.');
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    showAlert(`Password reset email sent to ${email}.`, 'success');
    if (forgotPanel) forgotPanel.style.display = 'none';
  } catch (err) {
    showAlert(formatAuthError(err, 'Could not send password reset email.'));
  }
});

// Email/Password Signup
const signupForm = document.getElementById('signupForm');
if (signupForm) {
  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('signupName').value.trim();
    const email = document.getElementById('signupEmail').value.trim();
    const password = document.getElementById('signupPassword').value;
    const confirm = document.getElementById('signupConfirm').value;

    if (name.length < 2) {
      showAlert('Please enter your full name.');
      return;
    }
    if (!email.includes('@')) {
      showAlert('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      showAlert('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirm) {
      showAlert('Passwords do not match.');
      return;
    }

    const btn = document.getElementById('signupSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Creating account...';
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      await sendEmailVerification(cred.user);
      showAlert(
        'Account created! A verification email has been sent to your inbox. Please verify your email, then click "I Verified — Refresh" on your dashboard.',
        'success'
      );
      setTimeout(() => {
        window.location.href = '/profile.html';
      }, 1600);
    } catch (err) {
      showAlert(formatAuthError(err, 'Registration failed.'));
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
  });
}
