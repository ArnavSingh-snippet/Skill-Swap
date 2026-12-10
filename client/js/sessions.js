import {
  db,
  collection,
  query,
  where,
  limit,
  onSnapshot,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { initProtectedPage } from './authGuard.js';
import { apiRequest } from './api.js';
import { closeModal, escapeHtml, openModal, showToast } from './ui.js';

let currentUser = null;
let acceptedExchanges = [];
let allSessions = [];
let currentTab = 'upcoming';

let jitsiApi = null;
let leafletMap = null;
let leafletMarker = null;
let activeMapSession = null;

function loadJitsiScript(domain) {
  return new Promise((resolve, reject) => {
    if (window.JitsiMeetExternalAPI) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = `https://${domain}/external_api.js`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load Jitsi External API from ${domain}.`));
    document.head.appendChild(s);
  });
}

function disposeJitsi() {
  if (jitsiApi) {
    try {
      jitsiApi.dispose();
    } catch {
      // Ignore
    }
    jitsiApi = null;
  }
  const mount = document.getElementById('jitsiMount');
  if (mount) mount.innerHTML = '';
}

async function openJitsiMeeting(session) {
  const mount = document.getElementById('jitsiMount');
  const notice = document.getElementById('jitsiSecurityNotice');
  document.getElementById('jitsiRoomTitle').textContent = session.title;
  document.getElementById('jitsiRoomMeta').textContent = `${session.date} ${session.startTime}–${session.endTime} (${session.timezone})`;
  mount.innerHTML = `<div class="loading-state" style="background:transparent; color:#fff; border:none;">Authorizing video room...</div>`;
  openModal('jitsiModal');

  try {
    const access = await apiRequest(`/api/sessions/${encodeURIComponent(session.id)}/jitsi-access`, {
      method: 'POST',
    });

    notice.textContent = access.securityNotice;
    await loadJitsiScript(access.domain);
    mount.innerHTML = '';

    const options = {
      roomName: access.roomName,
      width: '100%',
      height: 480,
      parentNode: mount,
      userInfo: {
        displayName: currentUser.displayName || currentUser.email,
        email: currentUser.email,
      },
      configOverwrite: {
        prejoinPageEnabled: true,
        startWithAudioMuted: false,
        startWithVideoMuted: false,
      },
    };
    if (access.jwt) {
      options.jwt = access.jwt;
    }

    jitsiApi = new window.JitsiMeetExternalAPI(access.domain, options);
    jitsiApi.addListener('readyToClose', () => {
      disposeJitsi();
      closeModal('jitsiModal');
    });
  } catch (err) {
    mount.innerHTML = `<div class="alert-banner alert-danger" style="margin:20px;"><span>${escapeHtml(err.message)}</span></div>`;
  }
}

function initOrUpdateLeafletMap(lat, lng, label) {
  if (!window.L) return;
  const mapEl = document.getElementById('leafletMapBox');
  if (!leafletMap) {
    leafletMap = window.L.map(mapEl).setView([lat, lng], 14);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(leafletMap);
  } else {
    leafletMap.setView([lat, lng], 14);
  }
  if (leafletMarker) leafletMarker.remove();
  leafletMarker = window.L.marker([lat, lng]).addTo(leafletMap).bindPopup(label).openPopup();
  setTimeout(() => leafletMap.invalidateSize(), 120);
}

function openMeetupMap(session) {
  activeMapSession = session;
  const statusEl = document.getElementById('mapCurrentStatus');
  const dirsHost = document.getElementById('mapDirectionsHost');
  document.getElementById('placeResultsHost').innerHTML = '';
  openModal('mapModal');

  const loc = session.offlineLocation;
  const ex = acceptedExchanges.find((e) => e.id === session.exchangeId);
  const isRequester = ex ? ex.requesterId === currentUser.uid : session.proposerId === currentUser.uid;

  if (loc) {
    const both = loc.confirmedByRequester && loc.confirmedByRecipient;
    const myConfirmed = isRequester ? loc.confirmedByRequester : loc.confirmedByRecipient;
    statusEl.innerHTML = `
      <div>
        <strong>${both ? 'Confirmed Meetup Destination:' : 'Proposed Destination:'}</strong>
        ${escapeHtml(loc.name)} (${escapeHtml(loc.placeType)}) — ${escapeHtml(loc.address)}
      </div>
      ${
        both
          ? '<span class="status-label status-accepted">Confirmed by both peers</span>'
          : myConfirmed
          ? '<span class="meta-line">Waiting for peer confirmation</span>'
          : `<button type="button" id="confirmVenueBtn" class="btn btn-primary btn-sm">Confirm This Destination</button>`
      }
    `;
    document.getElementById('confirmVenueBtn')?.addEventListener('click', async () => {
      try {
        await apiRequest(`/api/sessions/${encodeURIComponent(session.id)}/location`, {
          method: 'POST',
          body: JSON.stringify({ action: 'confirm' }),
        });
        showToast('Meetup destination confirmed!', 'success');
        closeModal('mapModal');
      } catch (err) {
        showToast(err.message || 'Could not confirm destination.', 'error');
      }
    });

    initOrUpdateLeafletMap(loc.lat, loc.lng, escapeHtml(loc.name));
    dirsHost.innerHTML = `
      <span class="meta-line">Coordinates: <span class="mono">${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}</span></span>
      <div style="display:flex; gap:8px;">
        <a class="btn btn-secondary btn-sm" href="https://www.openstreetmap.org/directions?to=${loc.lat}%2C${loc.lng}" target="_blank" rel="noopener noreferrer">OpenStreetMap Directions</a>
        <a class="btn btn-secondary btn-sm" href="https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}" target="_blank" rel="noopener noreferrer">Google Maps Directions</a>
      </div>
    `;
  } else {
    statusEl.innerHTML = `<span>No public venue proposed yet. Search for a public library, cafe, or study hall below.</span>`;
    dirsHost.innerHTML = '';
    initOrUpdateLeafletMap(37.7749, -122.4194, 'Search a public venue above');
  }
}

function renderSessions() {
  const host = document.getElementById('sessionsListHost');
  const filtered = allSessions.filter((s) =>
    currentTab === 'upcoming'
      ? ['proposed', 'accepted', 'rescheduled'].includes(s.status)
      : ['completed', 'rejected', 'cancelled'].includes(s.status)
  );

  if (filtered.length === 0) {
    host.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1;">
        <p>No ${escapeHtml(currentTab)} sessions yet.</p>
        ${
          acceptedExchanges.length > 0
            ? `<div style="margin-top:12px;"><button type="button" id="emptyProposeBtn" class="btn btn-primary btn-sm">Propose Session</button></div>`
            : `<div style="margin-top:12px;"><a href="/explore.html" class="btn btn-secondary btn-sm">Find an Exchange Partner First</a></div>`
        }
      </div>
    `;
    document.getElementById('emptyProposeBtn')?.addEventListener('click', () => openSessionForm());
    return;
  }

  host.innerHTML = filtered
    .map((s) => {
      const waitingOnPeer = s.lastActorId === currentUser.uid;
      let actionsHtml = '';

      if (['proposed', 'rescheduled'].includes(s.status)) {
        if (!waitingOnPeer) {
          actionsHtml += `
            <button type="button" class="btn btn-primary btn-sm" data-sess-respond="${escapeHtml(s.id)}" data-decision="accepted">Accept Slot</button>
            <button type="button" class="btn btn-danger btn-sm" data-sess-respond="${escapeHtml(s.id)}" data-decision="rejected">Reject</button>
          `;
        } else {
          actionsHtml += `<span class="meta-line">Waiting for peer response</span>`;
        }
        actionsHtml += `
          <button type="button" class="btn btn-secondary btn-sm" data-sess-resched="${escapeHtml(s.id)}">Reschedule</button>
          <button type="button" class="btn btn-danger btn-sm" data-sess-life="${escapeHtml(s.id)}" data-status="cancelled">Cancel</button>
        `;
      } else if (s.status === 'accepted') {
        if (s.meetingType === 'online') {
          actionsHtml += `<button type="button" class="btn btn-primary btn-sm" data-join-jitsi="${escapeHtml(s.id)}">Join Jitsi Video Room</button>`;
        } else {
          actionsHtml += `<button type="button" class="btn btn-primary btn-sm" data-open-map="${escapeHtml(s.id)}">Meetup Map &amp; Venue</button>`;
        }
        actionsHtml += `
          <button type="button" class="btn btn-secondary btn-sm" data-sess-resched="${escapeHtml(s.id)}">Reschedule</button>
          <button type="button" class="btn btn-accent btn-sm" data-sess-life="${escapeHtml(s.id)}" data-status="completed">Mark Completed</button>
          <button type="button" class="btn btn-danger btn-sm" data-sess-life="${escapeHtml(s.id)}" data-status="cancelled">Cancel</button>
        `;
      }

      const locSummary = s.offlineLocation
        ? `<div class="meta-line" style="margin-top:8px;">
            <span>Venue: <strong>${escapeHtml(s.offlineLocation.name)}</strong></span>
            <span class="meta-sep">·</span>
            <span>${s.offlineLocation.confirmedByRequester && s.offlineLocation.confirmedByRecipient ? 'Confirmed by both' : 'Needs confirmation'}</span>
          </div>`
        : s.meetingType === 'offline'
        ? `<div class="meta-line" style="margin-top:8px;"><span>No public venue selected yet — click Meetup Map to choose one.</span></div>`
        : '';

      return `
        <article class="surface-card">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
            <div>
              <h2 style="font-size:1.14rem;">${escapeHtml(s.title)}</h2>
              <div class="meta-line" style="margin-top:4px;">
                <span class="status-label status-${escapeHtml(s.status)}">${escapeHtml(s.status.toUpperCase())}</span>
                <span class="meta-sep">·</span>
                <span>${s.meetingType === 'online' ? 'Online Video (Jitsi)' : 'Offline Public Meetup'}</span>
              </div>
            </div>
            <span class="mono" style="font-weight:600; color:var(--indigo-600);">${escapeHtml(s.date)}</span>
          </div>

          <div style="margin-top:12px; padding:10px 12px; background:var(--bg-canvas); border-radius:var(--radius-sm); border:1px solid var(--border-hairline);">
            <div><strong>Topic:</strong> ${escapeHtml(s.skillTopic)}</div>
            <div class="mono" style="margin-top:4px; font-size:0.86rem;">${escapeHtml(s.startTime)} – ${escapeHtml(s.endTime)} (${escapeHtml(s.timezone)})</div>
          </div>

          ${locSummary}

          <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:16px; padding-top:14px; border-top:1px solid var(--border-hairline); align-items:center;">
            ${s.meetingType === 'offline' && ['proposed', 'rescheduled'].includes(s.status) ? `<button type="button" class="btn btn-secondary btn-sm" data-open-map="${escapeHtml(s.id)}">Propose / View Map</button>` : ''}
            ${actionsHtml}
          </div>
        </article>
      `;
    })
    .join('');

  host.querySelectorAll('[data-sess-respond]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-sess-respond');
      const decision = btn.getAttribute('data-decision');
      btn.disabled = true;
      try {
        await apiRequest(`/api/sessions/${encodeURIComponent(id)}/respond`, {
          method: 'POST',
          body: JSON.stringify({ decision }),
        });
        showToast(`Session ${decision}.`, 'success');
      } catch (err) {
        showToast(err.message || 'Could not update session.', 'error');
        btn.disabled = false;
      }
    });
  });

  host.querySelectorAll('[data-sess-life]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-sess-life');
      const status = btn.getAttribute('data-status');
      btn.disabled = true;
      try {
        await apiRequest(`/api/sessions/${encodeURIComponent(id)}/lifecycle`, {
          method: 'POST',
          body: JSON.stringify({ status }),
        });
        showToast(`Session marked ${status}.`, 'success');
      } catch (err) {
        showToast(err.message || 'Could not update session.', 'error');
        btn.disabled = false;
      }
    });
  });

  host.querySelectorAll('[data-sess-resched]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = allSessions.find((x) => x.id === btn.getAttribute('data-sess-resched'));
      if (s) openSessionForm(s);
    });
  });

  host.querySelectorAll('[data-join-jitsi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = allSessions.find((x) => x.id === btn.getAttribute('data-join-jitsi'));
      if (s) openJitsiMeeting(s);
    });
  });

  host.querySelectorAll('[data-open-map]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = allSessions.find((x) => x.id === btn.getAttribute('data-open-map'));
      if (s) openMeetupMap(s);
    });
  });
}

function openSessionForm(existingSession = null) {
  if (!existingSession && acceptedExchanges.length === 0) {
    showToast('Accept an exchange request before scheduling a session.', 'error');
    return;
  }

  const sel = document.getElementById('sessExchangeId');
  sel.innerHTML = acceptedExchanges
    .map((ex) => {
      const partner = ex.requesterId === currentUser.uid ? ex.recipientName : ex.requesterName;
      return `<option value="${escapeHtml(ex.id)}">${escapeHtml(partner)} (${escapeHtml(ex.requesterTeaches)} / ${escapeHtml(ex.recipientTeaches)})</option>`;
    })
    .join('');

  const tzInput = document.getElementById('sessTimezone');
  tzInput.value = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  if (existingSession) {
    document.getElementById('sessionModalTitle').textContent = `Reschedule: ${existingSession.title}`;
    document.getElementById('sessEditId').value = existingSession.id;
    document.getElementById('sessExchangeGroup').style.display = 'none';
    document.getElementById('sessTitleGroup').style.display = 'none';
    document.getElementById('sessTopicGroup').style.display = 'none';
    document.getElementById('sessDate').value = existingSession.date;
    document.getElementById('sessStart').value = existingSession.startTime;
    document.getElementById('sessEnd').value = existingSession.endTime;
    document.getElementById('sessType').value = existingSession.meetingType;
    document.getElementById('saveSessionBtn').textContent = 'Propose New Time';
  } else {
    document.getElementById('sessionModalTitle').textContent = 'Propose Learning Session';
    document.getElementById('sessEditId').value = '';
    document.getElementById('sessExchangeGroup').style.display = '';
    document.getElementById('sessTitleGroup').style.display = '';
    document.getElementById('sessTopicGroup').style.display = '';
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    document.getElementById('sessDate').value = tomorrow;
    document.getElementById('saveSessionBtn').textContent = 'Send Proposal';
  }
  openModal('sessionFormModal');
}

initProtectedPage((user) => {
  currentUser = user;

  document.getElementById('openNewSessionBtn')?.addEventListener('click', () => openSessionForm());

  document.querySelectorAll('[data-sess-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-sess-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentTab = tab.getAttribute('data-sess-tab') || 'upcoming';
      renderSessions();
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });

  // Jitsi controls
  document.getElementById('jitsiToggleAudioBtn')?.addEventListener('click', () => {
    jitsiApi?.executeCommand('toggleAudio');
  });
  document.getElementById('jitsiToggleVideoBtn')?.addEventListener('click', () => {
    jitsiApi?.executeCommand('toggleVideo');
  });
  document.getElementById('jitsiShareBtn')?.addEventListener('click', () => {
    jitsiApi?.executeCommand('toggleShareScreen');
  });
  document.getElementById('jitsiLeaveBtn')?.addEventListener('click', () => {
    disposeJitsi();
    closeModal('jitsiModal');
  });

  // Session Propose / Reschedule Submit
  document.getElementById('sessionForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('sessEditId').value;
    const btn = document.getElementById('saveSessionBtn');
    btn.disabled = true;

    try {
      if (editId) {
        await apiRequest(`/api/sessions/${encodeURIComponent(editId)}/reschedule`, {
          method: 'POST',
          body: JSON.stringify({
            date: document.getElementById('sessDate').value,
            startTime: document.getElementById('sessStart').value,
            endTime: document.getElementById('sessEnd').value,
            timezone: document.getElementById('sessTimezone').value.trim(),
            meetingType: document.getElementById('sessType').value,
          }),
        });
        showToast('Session rescheduled and peer notified.', 'success');
      } else {
        await apiRequest('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({
            exchangeId: document.getElementById('sessExchangeId').value,
            title: document.getElementById('sessTitle').value.trim(),
            skillTopic: document.getElementById('sessTopic').value.trim(),
            date: document.getElementById('sessDate').value,
            startTime: document.getElementById('sessStart').value,
            endTime: document.getElementById('sessEnd').value,
            timezone: document.getElementById('sessTimezone').value.trim(),
            meetingType: document.getElementById('sessType').value,
          }),
        });
        showToast('Session proposal sent!', 'success');
      }
      closeModal('sessionFormModal');
    } catch (err) {
      showToast(err.message || 'Could not save session.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // OpenStreetMap Nominatim Public Place Search
  document.getElementById('placeSearchForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = document.getElementById('placeSearchInput').value.trim();
    const placeType = document.getElementById('placeTypeSelect').value;
    const resultsHost = document.getElementById('placeResultsHost');
    if (q.length < 2) {
      showToast('Enter at least 2 characters to search public places.', 'error');
      return;
    }

    resultsHost.innerHTML = `<div class="meta-line">Searching OpenStreetMap public venues...</div>`;
    try {
      const data = await apiRequest(`/api/maps/search?q=${encodeURIComponent(q)}`);
      const places = data.places || [];
      if (places.length === 0) {
        resultsHost.innerHTML = `<div class="meta-line">No venues found. Try adding a city name (e.g., "Central Library Austin").</div>`;
        return;
      }

      resultsHost.innerHTML = places
        .slice(0, 5)
        .map(
          (pl, idx) => `
          <div class="surface-card-compact" style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:10px 12px;">
            <div style="min-width:0;">
              <strong>${escapeHtml(pl.name)}</strong>
              <div class="meta-line" style="font-size:0.78rem;">${escapeHtml(pl.address)}</div>
            </div>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-secondary btn-sm" data-preview-place="${idx}">Preview</button>
              <button type="button" class="btn btn-primary btn-sm" data-select-place="${idx}">Propose Spot</button>
            </div>
          </div>
        `
        )
        .join('');

      resultsHost.querySelectorAll('[data-preview-place]').forEach((b) => {
        b.addEventListener('click', () => {
          const pl = places[Number(b.getAttribute('data-preview-place'))];
          initOrUpdateLeafletMap(pl.lat, pl.lng, escapeHtml(pl.name));
        });
      });

      resultsHost.querySelectorAll('[data-select-place]').forEach((b) => {
        b.addEventListener('click', async () => {
          const pl = places[Number(b.getAttribute('data-select-place'))];
          if (!activeMapSession) return;
          b.disabled = true;
          try {
            const res = await apiRequest(`/api/sessions/${encodeURIComponent(activeMapSession.id)}/location`, {
              method: 'POST',
              body: JSON.stringify({
                action: 'propose',
                name: pl.name,
                address: pl.address,
                lat: pl.lat,
                lng: pl.lng,
                placeType,
              }),
            });
            activeMapSession.offlineLocation = res.offlineLocation;
            openMeetupMap(activeMapSession);
            showToast(`Proposed ${pl.name} as meetup destination.`, 'success');
          } catch (err) {
            showToast(err.message || 'Could not propose venue.', 'error');
            b.disabled = false;
          }
        });
      });
    } catch (err) {
      resultsHost.innerHTML = `<div class="alert-banner alert-danger"><span>${escapeHtml(err.message)}</span></div>`;
    }
  });

  // Load accepted exchanges + real-time sessions
  onSnapshot(
    query(collection(db, 'exchanges'), where('participantIds', 'array-contains', user.uid), limit(50)),
    (snap) => {
      acceptedExchanges = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((e) => e.status === 'accepted');
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'exchanges')
  );

  onSnapshot(
    query(collection(db, 'sessions'), where('participantIds', 'array-contains', user.uid), limit(80)),
    (snap) => {
      allSessions = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
      renderSessions();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'sessions')
  );
});
