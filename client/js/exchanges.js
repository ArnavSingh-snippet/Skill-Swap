import {
  db,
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
import { initProtectedPage } from './authGuard.js';
import { apiRequest } from './api.js';
import { closeModal, escapeHtml, formatTimestamp, openModal, showToast } from './ui.js';

let currentTab = 'pending';
let allExchanges = [];
let currentUserUid = null;
const reviewedIds = new Set();

async function checkReviewedExchanges(exchanges, uid) {
  const completed = exchanges.filter((e) => e.status === 'completed');
  await Promise.all(
    completed.map(async (ex) => {
      const reviewId = `${ex.id}_${uid}`;
      if (reviewedIds.has(ex.id)) return;
      try {
        const snap = await getDoc(doc(db, 'reviews', reviewId));
        if (snap.exists()) reviewedIds.add(ex.id);
      } catch {
        // Ignore
      }
    })
  );
}

function renderExchanges() {
  const host = document.getElementById('exchangesListHost');
  const filtered = allExchanges.filter((ex) => {
    if (currentTab === 'pending') return ex.status === 'pending';
    if (currentTab === 'accepted') return ex.status === 'accepted';
    if (currentTab === 'completed') return ex.status === 'completed';
    return ex.status === 'rejected' || ex.status === 'cancelled';
  });

  if (filtered.length === 0) {
    host.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1;">
        <p>No ${escapeHtml(currentTab)} exchanges right now.</p>
        <div style="margin-top:12px;"><a href="/explore.html" class="btn btn-primary btn-sm">Explore Peers</a></div>
      </div>
    `;
    return;
  }

  host.innerHTML = filtered
    .map((ex) => {
      const isRequester = ex.requesterId === currentUserUid;
      const partnerName = isRequester ? ex.recipientName : ex.requesterName;
      const partnerId = isRequester ? ex.recipientId : ex.requesterId;
      const myConfirmed = isRequester ? ex.requesterConfirmedComplete : ex.recipientConfirmedComplete;
      const partnerConfirmed = isRequester ? ex.recipientConfirmedComplete : ex.requesterConfirmedComplete;

      let actionsHtml = '';
      if (ex.status === 'pending') {
        if (!isRequester) {
          actionsHtml = `
            <button type="button" class="btn btn-primary btn-sm" data-ex-respond="${escapeHtml(ex.id)}" data-decision="accepted">Accept Request</button>
            <button type="button" class="btn btn-danger btn-sm" data-ex-respond="${escapeHtml(ex.id)}" data-decision="rejected">Reject</button>
          `;
        } else {
          actionsHtml = `
            <button type="button" class="btn btn-secondary btn-sm" data-ex-cancel="${escapeHtml(ex.id)}">Cancel Request</button>
          `;
        }
      } else if (ex.status === 'accepted') {
        actionsHtml = `
          <a href="/messages.html?exchangeId=${encodeURIComponent(ex.id)}" class="btn btn-primary btn-sm">Open Chat</a>
          <a href="/sessions.html?exchangeId=${encodeURIComponent(ex.id)}" class="btn btn-secondary btn-sm">Schedule Session</a>
          ${
            myConfirmed
              ? `<span class="meta-line">You confirmed completion (waiting for ${escapeHtml(partnerName)})</span>`
              : `<button type="button" class="btn btn-accent btn-sm" data-ex-complete="${escapeHtml(ex.id)}">Confirm Completion</button>`
          }
          <button type="button" class="btn btn-danger btn-sm" data-ex-cancel="${escapeHtml(ex.id)}">Cancel</button>
        `;
      } else if (ex.status === 'completed') {
        const alreadyReviewed = reviewedIds.has(ex.id);
        actionsHtml = `
          <a href="/messages.html?exchangeId=${encodeURIComponent(ex.id)}" class="btn btn-secondary btn-sm">Chat History</a>
          ${
            alreadyReviewed
              ? `<span class="status-label status-completed">Review Submitted</span>`
              : `<button type="button" class="btn btn-primary btn-sm" data-open-review="${escapeHtml(ex.id)}" data-partner="${escapeHtml(partnerName)}">Leave Review</button>`
          }
        `;
      }

      return `
        <article class="surface-card">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
            <div>
              <h2 style="font-size:1.15rem;">
                <a href="/profile.html?uid=${encodeURIComponent(partnerId)}">${escapeHtml(partnerName)}</a>
              </h2>
              <div class="meta-line" style="margin-top:4px;">
                <span class="status-label status-${escapeHtml(ex.status)}">${escapeHtml(ex.status.toUpperCase())}</span>
                <span class="meta-sep">·</span>
                <span class="mono">${ex.matchScore ?? 0}% match</span>
                <span class="meta-sep">·</span>
                <span>${escapeHtml(formatTimestamp(ex.updatedAt || ex.createdAt))}</span>
              </div>
            </div>
            <span class="meta-line">${isRequester ? 'Sent by you' : 'Incoming request'}</span>
          </div>

          <div style="margin-top:12px; padding:10px 12px; background:var(--bg-canvas); border-radius:var(--radius-sm); border:1px solid var(--border-hairline);">
            <div><strong>${escapeHtml(ex.requesterName)} teaches:</strong> ${escapeHtml(ex.requesterTeaches)}</div>
            <div style="margin-top:4px;"><strong>${escapeHtml(ex.recipientName)} teaches:</strong> ${escapeHtml(ex.recipientTeaches)}</div>
          </div>

          ${ex.introMessage ? `<p style="margin-top:10px; font-size:0.9rem; color:var(--text-secondary);">"${escapeHtml(ex.introMessage)}"</p>` : ''}
          <p style="margin-top:8px; font-size:0.84rem; color:var(--text-muted);">${escapeHtml(ex.matchExplanation || '')}</p>

          ${
            ex.status === 'accepted'
              ? `<div class="meta-line" style="margin-top:10px;">
                  <span>Completion: You (${myConfirmed ? 'Confirmed' : 'Pending'}) · ${escapeHtml(partnerName)} (${partnerConfirmed ? 'Confirmed' : 'Pending'})</span>
                </div>`
              : ''
          }

          <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:16px; padding-top:14px; border-top:1px solid var(--border-hairline); align-items:center;">
            ${actionsHtml}
          </div>
        </article>
      `;
    })
    .join('');

  host.querySelectorAll('[data-ex-respond]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ex-respond');
      const decision = btn.getAttribute('data-decision');
      btn.disabled = true;
      try {
        await apiRequest(`/api/exchanges/${encodeURIComponent(id)}/respond`, {
          method: 'POST',
          body: JSON.stringify({ decision }),
        });
        showToast(`Exchange ${decision}.`, 'success');
      } catch (err) {
        showToast(err.message || 'Could not update exchange.', 'error');
        btn.disabled = false;
      }
    });
  });

  host.querySelectorAll('[data-ex-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ex-cancel');
      btn.disabled = true;
      try {
        await apiRequest(`/api/exchanges/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
        showToast('Exchange cancelled.', 'success');
      } catch (err) {
        showToast(err.message || 'Could not cancel exchange.', 'error');
        btn.disabled = false;
      }
    });
  });

  host.querySelectorAll('[data-ex-complete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ex-complete');
      btn.disabled = true;
      try {
        const res = await apiRequest(`/api/exchanges/${encodeURIComponent(id)}/confirm-completion`, {
          method: 'POST',
        });
        showToast(
          res.status === 'completed'
            ? 'Exchange completed! Both participants confirmed.'
            : 'Completion confirmed. Waiting for your partner.',
          'success'
        );
      } catch (err) {
        showToast(err.message || 'Could not confirm completion.', 'error');
        btn.disabled = false;
      }
    });
  });

  host.querySelectorAll('[data-open-review]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const exId = btn.getAttribute('data-open-review');
      const partner = btn.getAttribute('data-partner');
      document.getElementById('revExchangeId').value = exId;
      document.getElementById('reviewModalSub').textContent = `Share genuine feedback for your completed exchange with ${partner}.`;
      document.getElementById('revComment').value = '';
      openModal('reviewModal');
    });
  });
}

initProtectedPage((user) => {
  currentUserUid = user.uid;

  document.querySelectorAll('[data-ex-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-ex-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentTab = tab.getAttribute('data-ex-tab') || 'pending';
      renderExchanges();
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });

  document.getElementById('reviewForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('submitReviewBtn');
    btn.disabled = true;
    const exId = document.getElementById('revExchangeId').value;
    try {
      await apiRequest('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          exchangeId: exId,
          rating: Number(document.getElementById('revRating').value),
          comment: document.getElementById('revComment').value.trim(),
        }),
      });
      reviewedIds.add(exId);
      closeModal('reviewModal');
      showToast('Review published!', 'success');
      renderExchanges();
    } catch (err) {
      showToast(err.message || 'Could not submit review.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  const q = query(
    collection(db, 'exchanges'),
    where('participantIds', 'array-contains', user.uid),
    limit(100)
  );
  onSnapshot(
    q,
    async (snap) => {
      allExchanges = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
      await checkReviewedExchanges(allExchanges, user.uid);
      renderExchanges();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'exchanges');
    }
  );
});
