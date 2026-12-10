import {
  db,
  collection,
  query,
  where,
  limit,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { initProtectedPage } from './authGuard.js';
import { escapeHtml, formatTimestamp, safeUrl, showToast } from './ui.js';

let allNotifications = [];
let filterMode = 'all';

function renderNotifications() {
  const host = document.getElementById('notificationsListHost');
  const items = filterMode === 'unread' ? allNotifications.filter((n) => !n.read) : allNotifications;

  if (items.length === 0) {
    host.innerHTML = `<div class="empty-state"><p>${filterMode === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}</p></div>`;
    return;
  }

  host.innerHTML = items
    .map((n) => {
      const link = safeUrl(n.link || '/dashboard.html') || '/dashboard.html';
      return `
        <article class="surface-card-compact" style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; ${!n.read ? 'background:var(--indigo-50); border-color:var(--indigo-100);' : ''}">
          <div style="flex:1; min-width:240px;">
            <div class="meta-line" style="margin-bottom:4px;">
              <strong>${escapeHtml(n.title)}</strong>
              <span class="meta-sep">·</span>
              <span>${!n.read ? 'Unread' : 'Read'}</span>
              <span class="meta-sep">·</span>
              <span>${escapeHtml(formatTimestamp(n.createdAt))}</span>
            </div>
            <p style="font-size:0.9rem; color:var(--text-secondary);">${escapeHtml(n.body)}</p>
          </div>
          <div style="display:flex; gap:8px; align-items:center;">
            <a href="${escapeHtml(link)}" class="btn btn-secondary btn-sm">Open</a>
            ${!n.read ? `<button type="button" class="btn btn-primary btn-sm" data-mark-read="${escapeHtml(n.id)}">Mark Read</button>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" data-delete-notif="${escapeHtml(n.id)}">Dismiss</button>
          </div>
        </article>
      `;
    })
    .join('');

  host.querySelectorAll('[data-mark-read]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-mark-read');
      try {
        await updateDoc(doc(db, 'notifications', id), { read: true });
      } catch (err) {
        showToast(err.message || 'Failed to mark read.', 'error');
        handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
      }
    });
  });

  host.querySelectorAll('[data-delete-notif]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-delete-notif');
      try {
        await deleteDoc(doc(db, 'notifications', id));
      } catch (err) {
        showToast(err.message || 'Failed to dismiss.', 'error');
      }
    });
  });
}

initProtectedPage((user) => {
  document.querySelectorAll('[data-notif-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-notif-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      filterMode = btn.getAttribute('data-notif-filter') || 'all';
      renderNotifications();
    });
  });

  document.getElementById('markAllReadBtn')?.addEventListener('click', async () => {
    const unread = allNotifications.filter((n) => !n.read);
    if (unread.length === 0) return;
    try {
      await Promise.all(unread.map((n) => updateDoc(doc(db, 'notifications', n.id), { read: true })));
      showToast('All notifications marked as read.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not update all notifications.', 'error');
    }
  });

  const q = query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(80));
  onSnapshot(
    q,
    (snap) => {
      allNotifications = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      renderNotifications();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
  );
});
