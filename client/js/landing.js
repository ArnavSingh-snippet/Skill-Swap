import {
  auth,
  db,
  onAuthStateChanged,
  collection,
  query,
  limit,
  getDocs,
} from './firebaseClient.js';
import { setupMobileDrawer } from './authGuard.js';
import { escapeHtml, formatTimestamp } from './ui.js';

setupMobileDrawer();

// FAQ Accordion
document.querySelectorAll('.faq-question').forEach((btn) => {
  btn.addEventListener('click', () => {
    const item = btn.closest('.faq-item');
    if (item) item.classList.toggle('open');
  });
});

// Update header CTAs & load genuine Firestore reviews when signed in
onAuthStateChanged(auth, async (user) => {
  const loginLink = document.getElementById('headerLoginLink');
  const primaryCta = document.getElementById('headerPrimaryCta');
  const heroBtn = document.getElementById('heroGetStartedBtn');

  if (user) {
    if (loginLink) {
      loginLink.textContent = 'Dashboard';
      loginLink.href = '/dashboard.html';
    }
    if (primaryCta) {
      primaryCta.textContent = 'Open App';
      primaryCta.href = '/dashboard.html';
    }
    if (heroBtn) {
      heroBtn.textContent = 'Go to Dashboard';
      heroBtn.href = '/dashboard.html';
    }

    const container = document.getElementById('genuineReviewsContainer');
    if (container) {
      try {
        const q = query(collection(db, 'reviews'), limit(6));
        const snap = await getDocs(q);
        if (snap.empty) {
          container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
              <p>No completed exchange reviews have been published yet. Complete an exchange to share the first verified review.</p>
            </div>
          `;
        } else {
          container.innerHTML = snap.docs
            .map((d) => {
              const r = d.data();
              const stars = '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating);
              return `
                <article class="surface-card">
                  <div class="meta-line" style="justify-content:space-between;">
                    <strong style="color:var(--indigo-600);">${escapeHtml(stars)}</strong>
                    <span>${escapeHtml(formatTimestamp(r.createdAt))}</span>
                  </div>
                  <p style="margin-top:10px; color:var(--text-primary);">"${escapeHtml(r.comment)}"</p>
                  <div class="meta-line" style="margin-top:14px;">
                    <strong>${escapeHtml(r.reviewerName)}</strong>
                    <span class="meta-sep">·</span>
                    <span>Skill: ${escapeHtml(r.skillTaught || 'Skill Exchange')}</span>
                  </div>
                </article>
              `;
            })
            .join('');
        }
      } catch {
        // Keep clean empty state if rules restrict
      }
    }
  }
});
