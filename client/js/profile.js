import {
  db,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { initProtectedPage } from './authGuard.js';
import { apiRequest } from './api.js';
import { escapeHtml, formatTimestamp, renderAvatarHtml, safeUrl, showToast } from './ui.js';

const CATEGORIES = [
  'Programming & Tech',
  'Design & Creative',
  'Data & Analytics',
  'Languages',
  'Music & Arts',
  'Communication & Business',
  'General Skills',
];

const PROFICIENCIES = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];

let teachSkills = [];
let learnSkills = [];

function renderSkillPills(containerId, list, type) {
  const host = document.getElementById(containerId);
  if (!host) return;
  if (list.length === 0) {
    host.innerHTML = `<span class="form-hint">No skills added yet.</span>`;
    return;
  }
  host.innerHTML = list
    .map(
      (s, idx) => `
      <span class="skill-item-tag">
        <span>${escapeHtml(s.name)} · ${escapeHtml(s.category)} · ${escapeHtml(s.proficiency)}</span>
        <button type="button" class="skill-remove-btn" data-remove-type="${type}" data-remove-idx="${idx}" aria-label="Remove ${escapeHtml(s.name)}">&times;</button>
      </span>
    `
    )
    .join('');

  host.querySelectorAll('[data-remove-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-remove-idx'));
      if (type === 'teach') {
        teachSkills.splice(idx, 1);
        renderSkillPills('teachSkillsHost', teachSkills, 'teach');
      } else {
        learnSkills.splice(idx, 1);
        renderSkillPills('learnSkillsHost', learnSkills, 'learn');
      }
    });
  });
}

async function loadReviewsForUser(targetUid) {
  const reviewsHost = document.getElementById('profileReviewsHost');
  try {
    const q = query(collection(db, 'reviews'), where('revieweeId', '==', targetUid), limit(30));
    const snap = await getDocs(q);
    if (snap.empty) {
      reviewsHost.innerHTML = `<div class="empty-state"><p>No reviews yet. Reviews appear after completed skill exchanges.</p></div>`;
      return { avg: 0, count: 0 };
    }
    const reviews = snap.docs.map((d) => d.data());
    const avg = (reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / reviews.length).toFixed(1);
    reviewsHost.innerHTML = `
      <div class="meta-line" style="margin-bottom:14px;">
        <strong>Average Rating: <span class="mono">${avg} / 5.0</span></strong>
        <span class="meta-sep">·</span>
        <span>${reviews.length} verified review(s)</span>
      </div>
      <div class="grid-2">
        ${reviews
          .map(
            (r) => `
          <div class="surface-card-compact">
            <div class="meta-line" style="justify-content:space-between;">
              <strong style="color:var(--indigo-600);">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</strong>
              <span>${escapeHtml(formatTimestamp(r.createdAt))}</span>
            </div>
            <p style="margin-top:8px;">"${escapeHtml(r.comment)}"</p>
            <div class="meta-line" style="margin-top:8px;">
              <strong>${escapeHtml(r.reviewerName)}</strong>
              <span class="meta-sep">·</span>
              <span>${escapeHtml(r.skillTaught || 'Exchange')}</span>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
    return { avg: Number(avg), count: reviews.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'reviews');
    return { avg: 0, count: 0 };
  }
}

initProtectedPage(async (user) => {
  const params = new URLSearchParams(window.location.search);
  const viewUid = params.get('uid') || user.uid;
  const isOwnProfile = viewUid === user.uid;
  const host = document.getElementById('profileContentHost');

  let profile = null;
  try {
    const snap = await getDoc(doc(db, 'public_profiles', viewUid));
    if (snap.exists()) profile = snap.data();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `public_profiles/${viewUid}`);
  }

  const reviewSummary = await loadReviewsForUser(viewUid);

  if (!isOwnProfile) {
    document.getElementById('profilePageTitle').textContent = profile?.displayName || 'Peer Profile';
    document.getElementById('profilePageSub').textContent = 'Public peer profile and verified exchange feedback.';
    document.getElementById('profileHeaderActions').innerHTML = `
      <a href="/explore.html" class="btn btn-secondary btn-sm">Back to Explore</a>
    `;

    if (!profile) {
      host.innerHTML = `<div class="empty-state"><p>This peer profile was not found.</p></div>`;
      return;
    }

    host.innerHTML = `
      <div class="surface-card">
        <div style="display:flex; flex-wrap:wrap; gap:18px; align-items:center;">
          ${renderAvatarHtml(profile.photoURL, profile.displayName, true)}
          <div>
            <h2 style="font-size:1.4rem;">${escapeHtml(profile.displayName)}</h2>
            <div class="meta-line" style="margin-top:4px;">
              <span>${escapeHtml(profile.generalLocation || 'Remote')}</span>
              <span class="meta-sep">·</span>
              <span>${escapeHtml(profile.meetingPreference || 'both')} sessions</span>
              <span class="meta-sep">·</span>
              <span>${escapeHtml(profile.availability || 'Flexible')}</span>
              <span class="meta-sep">·</span>
              <span class="mono">${reviewSummary.count > 0 ? `${reviewSummary.avg} ★ (${reviewSummary.count})` : 'No ratings yet'}</span>
            </div>
          </div>
        </div>
        <p style="margin-top:16px; color:var(--text-secondary);">${escapeHtml(profile.bio || 'No bio provided yet.')}</p>
        <div class="grid-2" style="margin-top:20px;">
          <div>
            <h3 style="font-size:1rem;">Skills They Can Teach</h3>
            <div class="skill-list-inline">${(profile.teachSkills || []).map((s) => `<span class="skill-item-tag">${escapeHtml(s.name)} · ${escapeHtml(s.proficiency)}</span>`).join('') || '<span class="form-hint">None</span>'}</div>
          </div>
          <div>
            <h3 style="font-size:1rem;">Skills They Want to Learn</h3>
            <div class="skill-list-inline">${(profile.learnSkills || []).map((s) => `<span class="skill-item-tag">${escapeHtml(s.name)} · ${escapeHtml(s.proficiency)}</span>`).join('') || '<span class="form-hint">None</span>'}</div>
          </div>
        </div>
      </div>
    `;
    return;
  }

  // Own profile editor
  teachSkills = Array.isArray(profile?.teachSkills) ? [...profile.teachSkills] : [];
  learnSkills = Array.isArray(profile?.learnSkills) ? [...profile.learnSkills] : [];

  const catOptions = CATEGORIES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  const profOptions = PROFICIENCIES.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');

  host.innerHTML = `
    <form id="profileEditForm" class="surface-card">
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:18px; margin-bottom:22px;">
        ${renderAvatarHtml(profile?.photoURL || user.photoURL || '', profile?.displayName || user.displayName || 'Member', true)}
        <div style="flex:1; min-width:240px;">
          <div class="form-group" style="margin-bottom:8px;">
            <label class="form-label" for="profPhotoUrl">Profile Picture URL (HTTPS or studio preset)</label>
            <input type="url" id="profPhotoUrl" class="form-control" maxlength="500" value="${escapeHtml(profile?.photoURL || user.photoURL || '')}" placeholder="/src/assets/images/avatar_mentor_python_1796901832910.jpg" />
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-preset-avatar="/src/assets/images/avatar_mentor_python_1796901832910.jpg">Use Studio Portrait 1</button>
            <button type="button" class="btn btn-secondary btn-sm" data-preset-avatar="/src/assets/images/avatar_mentor_design_1796901831233.jpg">Use Studio Portrait 2</button>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="form-group">
          <label class="form-label" for="profName">Display Name</label>
          <input type="text" id="profName" class="form-control" required maxlength="80" value="${escapeHtml(profile?.displayName || user.displayName || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="profLocation">General Location (City / Neighborhood only)</label>
          <input type="text" id="profLocation" class="form-control" maxlength="100" value="${escapeHtml(profile?.generalLocation || '')}" placeholder="e.g. Austin, TX or Remote" />
          <span class="form-hint">Never share your private home address on your profile.</span>
        </div>
        <div class="form-group">
          <label class="form-label" for="profAvailability">Availability</label>
          <input type="text" id="profAvailability" class="form-control" maxlength="160" value="${escapeHtml(profile?.availability || 'Weekends & Weekday Evenings')}" placeholder="e.g. Weekdays after 6 PM, Saturday mornings" />
        </div>
        <div class="form-group">
          <label class="form-label" for="profPref">Meeting Preference</label>
          <select id="profPref" class="form-control">
            <option value="both" ${profile?.meetingPreference === 'both' ? 'selected' : ''}>Both Online &amp; In-Person</option>
            <option value="online" ${profile?.meetingPreference === 'online' ? 'selected' : ''}>Online Video Only</option>
            <option value="offline" ${profile?.meetingPreference === 'offline' ? 'selected' : ''}>In-Person / Local Only</option>
          </select>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="profBio">Bio &amp; Teaching Approach</label>
        <textarea id="profBio" class="form-control" maxlength="600" placeholder="Share your background, what you love teaching, and what you are excited to learn...">${escapeHtml(profile?.bio || '')}</textarea>
      </div>

      <div class="grid-2" style="margin-top:20px; padding-top:20px; border-top:1px solid var(--border-hairline);">
        <div>
          <h3 style="font-size:1.05rem;">Skills You Can Teach</h3>
          <div class="skill-list-inline" id="teachSkillsHost" style="margin:10px 0 12px;"></div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <input type="text" id="newTeachName" class="form-control" maxlength="80" placeholder="e.g. Python" />
            <div style="display:flex; gap:8px;">
              <select id="newTeachCat" class="form-control">${catOptions}</select>
              <select id="newTeachProf" class="form-control">${profOptions}</select>
              <button type="button" id="addTeachBtn" class="btn btn-secondary">Add</button>
            </div>
          </div>
        </div>

        <div>
          <h3 style="font-size:1.05rem;">Skills You Want to Learn</h3>
          <div class="skill-list-inline" id="learnSkillsHost" style="margin:10px 0 12px;"></div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <input type="text" id="newLearnName" class="form-control" maxlength="80" placeholder="e.g. Graphic Design" />
            <div style="display:flex; gap:8px;">
              <select id="newLearnCat" class="form-control">${catOptions}</select>
              <select id="newLearnProf" class="form-control">${profOptions}</select>
              <button type="button" id="addLearnBtn" class="btn btn-secondary">Add</button>
            </div>
          </div>
        </div>
      </div>

      <div style="margin-top:18px; padding:14px; background:var(--bg-canvas); border:1px solid var(--border-hairline); border-radius:var(--radius-md); display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
        <div>
          <strong>AI Skill Normalizer &amp; Suggestions</strong>
          <div class="form-hint" id="aiSkillHint">Standardize abbreviations (e.g. "py" to "Python") and discover complementary skills.</div>
        </div>
        <button type="button" id="normalizeAiBtn" class="btn btn-accent btn-sm">Normalize &amp; Suggest Skills</button>
      </div>
      <div id="aiSuggestionsHost" style="margin-top:10px;"></div>

      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:24px;">
        <button type="submit" id="saveProfileBtn" class="btn btn-primary">Save Profile</button>
      </div>
    </form>
  `;

  renderSkillPills('teachSkillsHost', teachSkills, 'teach');
  renderSkillPills('learnSkillsHost', learnSkills, 'learn');

  host.querySelectorAll('[data-preset-avatar]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('profPhotoUrl').value = btn.getAttribute('data-preset-avatar');
    });
  });

  document.getElementById('addTeachBtn').addEventListener('click', () => {
    const name = document.getElementById('newTeachName').value.trim();
    if (!name) return;
    if (teachSkills.length >= 15) {
      showToast('Maximum 15 teaching skills allowed.', 'error');
      return;
    }
    teachSkills.push({
      name: name.slice(0, 80),
      category: document.getElementById('newTeachCat').value,
      proficiency: document.getElementById('newTeachProf').value,
    });
    document.getElementById('newTeachName').value = '';
    renderSkillPills('teachSkillsHost', teachSkills, 'teach');
  });

  document.getElementById('addLearnBtn').addEventListener('click', () => {
    const name = document.getElementById('newLearnName').value.trim();
    if (!name) return;
    if (learnSkills.length >= 15) {
      showToast('Maximum 15 learning interests allowed.', 'error');
      return;
    }
    learnSkills.push({
      name: name.slice(0, 80),
      category: document.getElementById('newLearnCat').value,
      proficiency: document.getElementById('newLearnProf').value,
    });
    document.getElementById('newLearnName').value = '';
    renderSkillPills('learnSkillsHost', learnSkills, 'learn');
  });

  document.getElementById('normalizeAiBtn').addEventListener('click', async () => {
    const allNames = [...teachSkills, ...learnSkills].map((s) => s.name);
    if (allNames.length === 0) {
      showToast('Add at least one skill first.', 'error');
      return;
    }
    const btn = document.getElementById('normalizeAiBtn');
    btn.disabled = true;
    btn.textContent = 'Analyzing...';
    try {
      const res = await apiRequest('/api/ai/normalize-skills', {
        method: 'POST',
        body: JSON.stringify({ skills: allNames }),
      });
      const map = new Map((res.normalized || []).map((n) => [n.raw.toLowerCase(), n]));
      teachSkills = teachSkills.map((s) => {
        const hit = map.get(s.name.toLowerCase());
        return hit ? { ...s, name: hit.canonical.slice(0, 80), category: hit.category.slice(0, 50) } : s;
      });
      learnSkills = learnSkills.map((s) => {
        const hit = map.get(s.name.toLowerCase());
        return hit ? { ...s, name: hit.canonical.slice(0, 80), category: hit.category.slice(0, 50) } : s;
      });
      renderSkillPills('teachSkillsHost', teachSkills, 'teach');
      renderSkillPills('learnSkillsHost', learnSkills, 'learn');

      const suggHost = document.getElementById('aiSuggestionsHost');
      if (res.suggestions && res.suggestions.length > 0) {
        suggHost.innerHTML = `
          <div class="meta-line">
            <span>Suggested complementary skills:</span>
            ${res.suggestions.map((sg) => `<button type="button" class="btn btn-secondary btn-sm" data-add-sugg="${escapeHtml(sg)}">+ Learn ${escapeHtml(sg)}</button>`).join('')}
          </div>
        `;
        suggHost.querySelectorAll('[data-add-sugg]').forEach((b) => {
          b.addEventListener('click', () => {
            if (learnSkills.length < 15) {
              learnSkills.push({
                name: b.getAttribute('data-add-sugg'),
                category: 'General Skills',
                proficiency: 'Beginner',
              });
              renderSkillPills('learnSkillsHost', learnSkills, 'learn');
              b.remove();
            }
          });
        });
      }
      showToast(res.usedGemini ? 'Skills normalized with Gemini AI.' : 'Skills normalized with alias dictionary.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not normalize skills.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Normalize & Suggest Skills';
    }
  });

  document.getElementById('profileEditForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!user.emailVerified) {
      showToast('Please verify your email address before saving your profile.', 'error');
      return;
    }
    const displayName = document.getElementById('profName').value.trim();
    if (!displayName) {
      showToast('Display name is required.', 'error');
      return;
    }
    const rawPhoto = document.getElementById('profPhotoUrl').value.trim();
    const photoURL = rawPhoto ? safeUrl(rawPhoto) : '';
    if (rawPhoto && !photoURL) {
      showToast('Profile photo URL must be a valid http/https or site path.', 'error');
      return;
    }

    const saveBtn = document.getElementById('saveProfileBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
      const meetingPreference = document.getElementById('profPref').value;
      const generalLocation = document.getElementById('profLocation').value.trim().slice(0, 100);
      const availability = document.getElementById('profAvailability').value.trim().slice(0, 160);
      const bio = document.getElementById('profBio').value.trim().slice(0, 600);

      // Ensure private /users/{uid} exists
      const privRef = doc(db, 'users', user.uid);
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        await setDoc(privRef, {
          uid: user.uid,
          email: user.email || '',
          displayName: displayName.slice(0, 80),
          role: 'user',
          accountStatus: 'active',
          privacyShowCity: true,
          privacyAllowDirectRequests: true,
          meetingPreference,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const pubRef = doc(db, 'public_profiles', user.uid);
      const pubSnap = await getDoc(pubRef);
      const commonFields = {
        displayName: displayName.slice(0, 80),
        photoURL: photoURL.slice(0, 500),
        bio,
        generalLocation,
        availability,
        meetingPreference,
        teachSkills,
        learnSkills,
        teachSkillNames: teachSkills.map((s) => s.name),
        learnSkillNames: learnSkills.map((s) => s.name),
        updatedAt: serverTimestamp(),
      };

      if (!pubSnap.exists()) {
        await setDoc(pubRef, {
          uid: user.uid,
          ...commonFields,
          ratingAvg: 0,
          ratingCount: 0,
          completedExchangesCount: 0,
          accountStatus: 'active',
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(pubRef, commonFields);
      }

      showToast('Profile saved cleanly!', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to save profile.', 'error');
      handleFirestoreError(err, OperationType.WRITE, `public_profiles/${user.uid}`);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Profile';
    }
  });
});
