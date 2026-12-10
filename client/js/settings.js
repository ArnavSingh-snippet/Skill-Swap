import {
  auth,
  db,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  updatePassword,
  sendPasswordResetEmail,
  serverTimestamp,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { initProtectedPage } from './authGuard.js';
import { showToast } from './ui.js';

initProtectedPage(async (user) => {
  document.getElementById('setAccountEmail').value = user.email || '';
  document.getElementById('setDisplayName').value = user.displayName || '';

  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const d = snap.data();
      document.getElementById('setDisplayName').value = d.displayName || user.displayName || '';
      document.getElementById('setMeetingPref').value = d.meetingPreference || 'both';
      document.getElementById('setShowCity').checked = d.privacyShowCity !== false;
      document.getElementById('setAllowRequests').checked = d.privacyAllowDirectRequests !== false;
    } else {
      document.getElementById('setShowCity').checked = true;
      document.getElementById('setAllowRequests').checked = true;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  document.getElementById('settingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!user.emailVerified) {
      showToast('Verify your email address before updating settings.', 'error');
      return;
    }
    const btn = document.getElementById('saveSettingsBtn');
    btn.disabled = true;
    try {
      const displayName = document.getElementById('setDisplayName').value.trim().slice(0, 80);
      const meetingPreference = document.getElementById('setMeetingPref').value;
      const privacyShowCity = document.getElementById('setShowCity').checked;
      const privacyAllowDirectRequests = document.getElementById('setAllowRequests').checked;

      const existing = await getDoc(userRef);
      if (!existing.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          email: user.email || '',
          displayName: displayName || 'Member',
          role: 'user',
          accountStatus: 'active',
          privacyShowCity,
          privacyAllowDirectRequests,
          meetingPreference,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(userRef, {
          displayName: displayName || existing.data().displayName,
          email: user.email || existing.data().email,
          privacyShowCity,
          privacyAllowDirectRequests,
          meetingPreference,
          updatedAt: serverTimestamp(),
        });
      }
      showToast('Settings saved!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not save settings.', 'error');
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('passwordChangeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPass = document.getElementById('newPasswordInput').value;
    if (newPass.length < 8) {
      showToast('New password must be at least 8 characters.', 'error');
      return;
    }
    try {
      await updatePassword(auth.currentUser, newPass);
      document.getElementById('newPasswordInput').value = '';
      showToast('Password updated successfully.', 'success');
    } catch (err) {
      showToast(
        err.code === 'auth/requires-recent-login'
          ? 'Please log out and log back in before changing your password.'
          : err.message || 'Could not update password.',
        'error'
      );
    }
  });

  document.getElementById('sendResetEmailBtn')?.addEventListener('click', async () => {
    if (!user.email) return;
    try {
      await sendPasswordResetEmail(auth, user.email);
      showToast(`Password reset email sent to ${user.email}.`, 'success');
    } catch (err) {
      showToast(err.message || 'Could not send reset email.', 'error');
    }
  });
});
