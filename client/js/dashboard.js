import {
  db,
  doc,
  getDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { initProtectedPage } from './authGuard.js';
import { apiRequest } from './api.js';
import { escapeHtml, formatTimestamp, renderAvatarHtml } from './ui.js';

initProtectedPage(async (user) => {
  const welcomeHeading = document.getElementById('welcomeHeading');
  const welcomeSubtext = document.getElementById('welcomeSubtext');

  // 1. Load Profile
  const profileHost = document.getElementById('profileSummaryHost');
  let myProfile = null;
  try {
    const snap = await getDoc(doc(db, 'public_profiles', user.uid));
    if (snap.exists()) {
      myProfile = snap.data();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `public_profiles/${user.uid}`);
  }

  const displayName = myProfile?.displayName || user.displayName || user.email?.split('@')[0] || 'Learner';
  if (welcomeHeading) welcomeHeading.textContent = `Welcome back, ${displayName}`;

  if (!myProfile) {
    if (welcomeSubtext) welcomeSubtext.textContent = 'Set up your teaching skills and learning goals to start matching.';
    profileHost.innerHTML = `
      <div class="empty-state">
        <p>Your public skill profile is not created yet.</p>
        <div style="margin-top:12px;">
          <a href="/profile.html" class="btn btn-primary btn-sm">Complete Profile</a>
        </div>
      </div>
    `;
  } else {
    if (welcomeSubtext) {
      welcomeSubtext.textContent = `${myProfile.generalLocation || 'Remote'} · ${myProfile.meetingPreference} preference · ${myProfile.availability || 'Flexible availability'}`;
    }
    const teachHtml = (myProfile.teachSkills || [])
      .map((s) => `<span class="skill-item-tag">${escapeHtml(s.name)} (${escapeHtml(s.proficiency)})</span>`)
      .join('') || '<span style="color:var(--text-muted);">None listed</span>';
    const learnHtml = (myProfile.learnSkills || [])
      .map((s) => `<span class="skill-item-tag">${escapeHtml(s.name)}</span>`)
      .join('') || '<span style="color:var(--text-muted);">None listed</span>';

    profileHost.innerHTML = `
      <div style="display:flex; align-items:center; gap:14px; margin-bottom:14px;">
        ${renderAvatarHtml(myProfile.photoURL, myProfile.displayName)}
        <div>
          <strong>${escapeHtml(myProfile.displayName)}</strong>
          <div class="meta-line"><span>${escapeHtml(myProfile.generalLocation || 'Location not set')}</span></div>
        </div>
      </div>
      <div style="margin-bottom:10px;">
        <div class="form-label" style="font-size:0.8rem;">Teaching</div>
        <div class="skill-list-inline">${teachHtml}</div>
      </div>
      <div>
        <div class="form-label" style="font-size:0.8rem;">Learning</div>
        <div class="skill-list-inline">${learnHtml}</div>
      </div>
    `;
  }

  // 2. Load Recommended Matches
  const matchesHost = document.getElementById('matchesSummaryHost');
  try {
    const res = await apiRequest('/api/matching/discover?ai=true');
    if (res.needsProfile || !res.matches || res.matches.length === 0) {
      matchesHost.innerHTML = `
        <div class="empty-state">
          <p>${escapeHtml(res.message || 'No mutual matches found yet. Check Explore Skills as more peers join.')}</p>
          <div style="margin-top:12px;"><a href="/explore.html" class="btn btn-secondary btn-sm">Explore Peers</a></div>
        </div>
      `;
    } else {
      const top = res.matches.slice(0, 3);
      matchesHost.innerHTML = top
        .map((m) => `
          <div class="surface-card-compact" style="margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
              <div>
                <strong>${escapeHtml(m.peer.displayName)}</strong>
                <div class="meta-line">
                  <span class="${m.isConfirmedMutual ? 'status-accepted' : 'status-pending'}">
                    ${m.isConfirmedMutual ? 'Mutual Match' : 'Potential Connection'}
                  </span>
                  <span class="meta-sep">·</span>
                  <span class="mono">${m.compatibilityScore}% fit</span>
                </div>
              </div>
              <a href="/explore.html?peer=${encodeURIComponent(m.peer.uid)}" class="btn btn-secondary btn-sm">View</a>
            </div>
            <p style="margin-top:8px; font-size:0.86rem; color:var(--text-secondary);">${escapeHtml(m.explanation)}</p>
          </div>
        `)
        .join('');
    }
  } catch (err) {
    matchesHost.innerHTML = `<div class="alert-banner alert-danger"><span>${escapeHtml(err.message)}</span></div>`;
  }

  // 3. Load Exchanges + Recent Messages
  const exchangesHost = document.getElementById('exchangesSummaryHost');
  const messagesHost = document.getElementById('recentMessagesHost');
  let exchanges = [];
  try {
    const exQ = query(
      collection(db, 'exchanges'),
      where('participantIds', 'array-contains', user.uid),
      limit(30)
    );
    const snap = await getDocs(exQ);
    exchanges = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'exchanges');
  }

  const pending = exchanges.filter((e) => e.status === 'pending');
  const active = exchanges.filter((e) => e.status === 'accepted');
  document.getElementById('statPending').textContent = String(pending.length);
  document.getElementById('statActive').textContent = String(active.length);

  const visibleExchanges = [...pending, ...active].slice(0, 4);
  if (visibleExchanges.length === 0) {
    exchangesHost.innerHTML = `
      <div class="empty-state">
        <p>No pending or active exchanges yet.</p>
        <div style="margin-top:12px;"><a href="/explore.html" class="btn btn-primary btn-sm">Browse Skills</a></div>
      </div>
    `;
  } else {
    exchangesHost.innerHTML = visibleExchanges
      .map((ex) => {
        const isRequester = ex.requesterId === user.uid;
        const partner = isRequester ? ex.recipientName : ex.requesterName;
        return `
          <div class="surface-card-compact" style="margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div>
              <strong>${escapeHtml(partner)}</strong>
              <div class="meta-line">
                <span class="status-label status-${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
                <span class="meta-sep">·</span>
                <span>${escapeHtml(ex.requesterTeaches)} / ${escapeHtml(ex.recipientTeaches)}</span>
              </div>
            </div>
            <a href="/exchanges.html" class="btn btn-secondary btn-sm">Open</a>
          </div>
        `;
      })
      .join('');
  }

  if (active.length === 0) {
    messagesHost.innerHTML = `<div class="empty-state"><p>Accepted exchanges unlock private real-time chat threads here.</p></div>`;
  } else {
    const previews = [];
    for (const ex of active.slice(0, 3)) {
      try {
        const msgQ = query(
          collection(db, 'exchanges', ex.id, 'messages'),
          orderBy('createdAt', 'desc'),
          limit(1)
        );
        const msgSnap = await getDocs(msgQ);
        const lastMsg = msgSnap.docs[0]?.data();
        const partner = ex.requesterId === user.uid ? ex.recipientName : ex.requesterName;
        previews.push({ exchangeId: ex.id, partner, lastMsg });
      } catch {
        // Skip inaccessible
      }
    }
    if (previews.length === 0) {
      messagesHost.innerHTML = `<div class="empty-state"><p>Start chatting with your accepted exchange partners.</p></div>`;
    } else {
      messagesHost.innerHTML = previews
        .map((p) => `
          <div class="surface-card-compact" style="margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div style="min-width:0;">
              <strong>${escapeHtml(p.partner)}</strong>
              <p style="font-size:0.86rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${p.lastMsg ? escapeHtml(p.lastMsg.text) : 'No messages yet — say hello!'}
              </p>
            </div>
            <a href="/messages.html?exchangeId=${encodeURIComponent(p.exchangeId)}" class="btn btn-secondary btn-sm">Chat</a>
          </div>
        `)
        .join('');
    }
  }

  // 4. Load Upcoming Sessions
  const sessionsHost = document.getElementById('sessionsSummaryHost');
  try {
    const sessQ = query(
      collection(db, 'sessions'),
      where('participantIds', 'array-contains', user.uid),
      limit(20)
    );
    const sessSnap = await getDocs(sessQ);
    const upcoming = sessSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((s) => ['proposed', 'accepted', 'rescheduled'].includes(s.status));
    document.getElementById('statSessions').textContent = String(upcoming.length);

    if (upcoming.length === 0) {
      sessionsHost.innerHTML = `
        <div class="empty-state">
          <p>No upcoming sessions scheduled yet.</p>
          <div style="margin-top:12px;"><a href="/sessions.html" class="btn btn-secondary btn-sm">Go to Sessions</a></div>
        </div>
      `;
    } else {
      sessionsHost.innerHTML = upcoming
        .slice(0, 4)
        .map((s) => `
          <div class="surface-card-compact" style="margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div>
              <strong>${escapeHtml(s.title)}</strong>
              <div class="meta-line">
                <span class="mono">${escapeHtml(s.date)} ${escapeHtml(s.startTime)}</span>
                <span class="meta-sep">·</span>
                <span>${escapeHtml(s.meetingType)}</span>
                <span class="meta-sep">·</span>
                <span class="status-label status-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span>
              </div>
            </div>
            <a href="/sessions.html?id=${encodeURIComponent(s.id)}" class="btn btn-secondary btn-sm">Details</a>
          </div>
        `)
        .join('');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'sessions');
  }

  // 5. Load Notifications
  const notifsHost = document.getElementById('recentNotifsHost');
  try {
    const nQ = query(
      collection(db, 'notifications'),
      where('recipientId', '==', user.uid),
      limit(20)
    );
    const nSnap = await getDocs(nQ);
    const notifs = nSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    const unreadCount = notifs.filter((n) => !n.read).length;
    document.getElementById('statAlerts').textContent = String(unreadCount);

    if (notifs.length === 0) {
      notifsHost.innerHTML = `<div class="empty-state"><p>You are all caught up—no notifications yet.</p></div>`;
    } else {
      notifsHost.innerHTML = notifs
        .slice(0, 4)
        .map((n) => `
          <div class="surface-card-compact" style="margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; gap:8px;">
              <strong>${escapeHtml(n.title)}</strong>
              <span class="meta-line">${escapeHtml(formatTimestamp(n.createdAt))}</span>
            </div>
            <p style="font-size:0.86rem; color:var(--text-secondary); margin-top:4px;">${escapeHtml(n.body)}</p>
          </div>
        `)
        .join('');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
});
