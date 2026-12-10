import { initProtectedPage } from './authGuard.js';
import { apiRequest } from './api.js';
import { closeModal, escapeHtml, openModal, renderAvatarHtml, showToast } from './ui.js';

let currentMatchFilter = 'all';
let latestMatches = [];

function buildFilterQuery() {
  const params = new URLSearchParams();
  const q = document.getElementById('filterQuery').value.trim();
  const cat = document.getElementById('filterCategory').value;
  const prof = document.getElementById('filterProficiency').value;
  const loc = document.getElementById('filterLocation').value.trim();
  const avail = document.getElementById('filterAvailability').value.trim();
  const pref = document.getElementById('filterMeetingPref').value;

  if (q) params.set('q', q);
  if (cat && cat !== 'all') params.set('category', cat);
  if (prof && prof !== 'all') params.set('proficiency', prof);
  if (loc) params.set('location', loc);
  if (avail) params.set('availability', avail);
  if (pref && pref !== 'all') params.set('meetingPreference', pref);
  if (currentMatchFilter !== 'all') params.set('matchType', currentMatchFilter);
  params.set('ai', 'true');
  return params.toString();
}

async function loadMatches() {
  const host = document.getElementById('exploreGridHost');
  const meta = document.getElementById('exploreResultsMeta');
  host.innerHTML = `<div class="loading-state" style="grid-column:1 / -1;">Evaluating matches and compatibility scores...</div>`;

  try {
    const data = await apiRequest(`/api/matching/discover?${buildFilterQuery()}`);
    if (data.needsProfile) {
      meta.textContent = '';
      host.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <h3>Complete Your Profile First</h3>
          <p style="margin-top:8px;">Add at least one skill you can teach and one skill you want to learn so SkillSwap can verify mutual matches.</p>
          <div style="margin-top:14px;"><a href="/profile.html" class="btn btn-primary">Set Up Profile</a></div>
        </div>
      `;
      return;
    }

    latestMatches = data.matches || [];
    meta.innerHTML = `
      <span>Showing <strong class="tabular-nums">${latestMatches.length}</strong> peers</span>
      <span class="meta-sep">·</span>
      <span class="status-accepted"><strong class="tabular-nums">${data.mutualCount || 0}</strong> Confirmed Mutual</span>
      <span class="meta-sep">·</span>
      <span class="status-pending"><strong class="tabular-nums">${data.potentialCount || 0}</strong> Potential (1-way)</span>
    `;

    if (latestMatches.length === 0) {
      host.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <p>No peers matched your current filters. Try clearing a filter or broadening your search.</p>
        </div>
      `;
      return;
    }

    host.innerHTML = latestMatches
      .map((m) => {
        const p = m.peer;
        const badgeClass =
          m.matchType === 'mutual'
            ? 'status-accepted'
            : m.matchType === 'potential'
            ? 'status-pending'
            : '';
        const badgeLabel =
          m.matchType === 'mutual'
            ? 'Confirmed Mutual Match'
            : m.matchType === 'potential'
            ? 'Potential Connection (1-Way)'
            : 'Community Member';

        const teachList = (p.teachSkills || [])
          .map((s) => `<span class="skill-item-tag">${escapeHtml(s.name)} · ${escapeHtml(s.proficiency)}</span>`)
          .join('');
        const learnList = (p.learnSkills || [])
          .map((s) => `<span class="skill-item-tag">${escapeHtml(s.name)}</span>`)
          .join('');

        return `
          <article class="surface-card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px;">
              <div style="display:flex; gap:12px; align-items:center;">
                ${renderAvatarHtml(p.photoURL, p.displayName)}
                <div>
                  <h2 style="font-size:1.12rem;">${escapeHtml(p.displayName)}</h2>
                  <div class="meta-line">
                    <span>${escapeHtml(p.generalLocation || 'Remote')}</span>
                    <span class="meta-sep">·</span>
                    <span>${escapeHtml(p.meetingPreference || 'both')}</span>
                    <span class="meta-sep">·</span>
                    <span>${escapeHtml(p.availability || 'Flexible')}</span>
                  </div>
                </div>
              </div>
              <div style="text-align:right;">
                <div class="mono" style="font-size:1.15rem; font-weight:700; color:var(--indigo-600);">${m.compatibilityScore}%</div>
                <div style="font-size:0.75rem; color:var(--text-muted);">compatibility</div>
              </div>
            </div>

            <div class="meta-line" style="margin-top:12px;">
              <span class="status-label ${badgeClass}">${escapeHtml(badgeLabel)}</span>
            </div>

            <p style="margin-top:10px; font-size:0.9rem; color:var(--text-secondary);">
              ${escapeHtml(m.explanation)}
            </p>

            <div class="meta-line" style="margin-top:10px; font-size:0.78rem;">
              <span>Skills ${m.scoreBreakdown.skillCompatibility}/50</span>
              <span class="meta-sep">·</span>
              <span>Level ${m.scoreBreakdown.proficiency}/15</span>
              <span class="meta-sep">·</span>
              <span>Time ${m.scoreBreakdown.availability}/15</span>
              <span class="meta-sep">·</span>
              <span>Loc ${m.scoreBreakdown.location}/10</span>
              <span class="meta-sep">·</span>
              <span>Mode ${m.scoreBreakdown.meetingPreference}/10</span>
            </div>

            <div style="margin-top:14px;">
              <div class="form-label" style="font-size:0.78rem; color:var(--text-muted);">Teaches</div>
              <div class="skill-list-inline">${teachList || '<span class="form-hint">None listed</span>'}</div>
            </div>

            <div style="margin-top:10px;">
              <div class="form-label" style="font-size:0.78rem; color:var(--text-muted);">Wants to Learn</div>
              <div class="skill-list-inline">${learnList || '<span class="form-hint">None listed</span>'}</div>
            </div>

            <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:16px; padding-top:14px; border-top:1px solid var(--border-hairline);">
              <button type="button" class="btn btn-primary btn-sm" data-request-uid="${escapeHtml(p.uid)}">Request Exchange</button>
              <a href="/profile.html?uid=${encodeURIComponent(p.uid)}" class="btn btn-secondary btn-sm">View Profile</a>
              <button type="button" class="btn btn-secondary btn-sm" data-report-uid="${escapeHtml(p.uid)}">Report</button>
            </div>
          </article>
        `;
      })
      .join('');

    host.querySelectorAll('[data-request-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.getAttribute('data-request-uid');
        const match = latestMatches.find((m) => m.peer.uid === uid);
        if (!match) return;
        document.getElementById('reqRecipientId').value = uid;
        document.getElementById('requestModalSub').textContent =
          `Propose a skill swap with ${match.peer.displayName} (${match.compatibilityScore}% match).`;
        document.getElementById('reqTeachSelect').value =
          match.aTeachesToB[0]?.teachSkill || '';
        document.getElementById('reqLearnSelect').value =
          match.bTeachesToA[0]?.teachSkill || match.peer.teachSkills?.[0]?.name || '';
        document.getElementById('reqIntroMsg').value = '';
        openModal('requestModal');
      });
    });

    host.querySelectorAll('[data-report-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('repTargetUid').value = btn.getAttribute('data-report-uid');
        document.getElementById('repDetails').value = '';
        openModal('reportModal');
      });
    });
  } catch (err) {
    host.innerHTML = `<div class="alert-banner alert-danger" style="grid-column:1 / -1;"><span>${escapeHtml(err.message)}</span></div>`;
  }
}

initProtectedPage(async () => {
  // Pre-fill category from URL query if present
  const urlParams = new URLSearchParams(window.location.search);
  const initialCat = urlParams.get('category');
  if (initialCat) {
    const catSelect = document.getElementById('filterCategory');
    if (catSelect) catSelect.value = initialCat;
  }

  document.querySelectorAll('[data-match-filter]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-match-filter]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentMatchFilter = tab.getAttribute('data-match-filter') || 'all';
      loadMatches();
    });
  });

  document.getElementById('exploreFilterForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    loadMatches();
  });

  document.getElementById('resetFiltersBtn')?.addEventListener('click', () => {
    document.getElementById('exploreFilterForm').reset();
    currentMatchFilter = 'all';
    document.querySelectorAll('[data-match-filter]').forEach((t) =>
      t.classList.toggle('active', t.getAttribute('data-match-filter') === 'all')
    );
    loadMatches();
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });

  document.getElementById('sendRequestForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('submitExchangeBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';
    try {
      await apiRequest('/api/exchanges', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: document.getElementById('reqRecipientId').value,
          requesterTeaches: document.getElementById('reqTeachSelect').value.trim(),
          recipientTeaches: document.getElementById('reqLearnSelect').value.trim(),
          introMessage: document.getElementById('reqIntroMsg').value.trim(),
        }),
      });
      closeModal('requestModal');
      showToast('Exchange request sent! Your peer has been notified.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not send exchange request.', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Send Request';
    }
  });

  document.getElementById('reportForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          reportedUserId: document.getElementById('repTargetUid').value,
          reason: document.getElementById('repReason').value,
          details: document.getElementById('repDetails').value.trim(),
        }),
      });
      closeModal('reportModal');
      showToast('Report submitted for administrator review.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not submit report.', 'error');
    }
  });

  await loadMatches();
});
