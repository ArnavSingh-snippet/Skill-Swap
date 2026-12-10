import {
  db,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  addDoc,
  serverTimestamp,
  handleFirestoreError,
  OperationType,
} from './firebaseClient.js';
import { initProtectedPage } from './authGuard.js';
import { escapeHtml, formatTimestamp, showToast } from './ui.js';

let currentUser = null;
let activeExchangeId = null;
let activeExchange = null;
let conversations = [];
let unsubMessages = null;
let unsubTyping = null;
let typingTimeout = null;
const unreadCounts = new Map();
const unreadUnsubs = new Map();

function renderConversations() {
  const listEl = document.getElementById('chatConversationsList');
  if (conversations.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state" style="border:none; background:transparent;">
        <p>No accepted exchanges yet.</p>
        <div style="margin-top:10px;"><a href="/exchanges.html" class="btn btn-secondary btn-sm">View Exchanges</a></div>
      </div>
    `;
    return;
  }

  listEl.innerHTML = conversations
    .map((ex) => {
      const isReq = ex.requesterId === currentUser.uid;
      const partnerName = isReq ? ex.recipientName : ex.requesterName;
      const unread = unreadCounts.get(ex.id) || 0;
      const isActive = ex.id === activeExchangeId;

      return `
        <button type="button" class="chat-conv-item ${isActive ? 'active' : ''}" data-open-chat="${escapeHtml(ex.id)}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <strong>${escapeHtml(partnerName)}</strong>
            ${unread > 0 ? `<span class="count-indicator">${unread} new</span>` : ''}
          </div>
          <div class="meta-line" style="font-size:0.78rem;">
            <span>${escapeHtml(ex.requesterTeaches)} / ${escapeHtml(ex.recipientTeaches)}</span>
          </div>
        </button>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-open-chat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectConversation(btn.getAttribute('data-open-chat'));
    });
  });
}

async function setTypingState(isTyping, online = true) {
  if (!activeExchangeId || !currentUser?.emailVerified) return;
  try {
    await setDoc(doc(db, 'exchanges', activeExchangeId, 'typing', currentUser.uid), {
      uid: currentUser.uid,
      isTyping: Boolean(isTyping),
      online: Boolean(online),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Presence write failure is non-fatal
  }
}

function selectConversation(exchangeId) {
  const ex = conversations.find((c) => c.id === exchangeId);
  if (!ex) return;

  if (activeExchangeId && activeExchangeId !== exchangeId) {
    setTypingState(false, false);
  }

  activeExchangeId = exchangeId;
  activeExchange = ex;
  renderConversations();

  const isReq = ex.requesterId === currentUser.uid;
  const partnerId = isReq ? ex.recipientId : ex.requesterId;
  const partnerName = isReq ? ex.recipientName : ex.requesterName;

  document.getElementById('chatPartnerName').textContent = partnerName;
  document.getElementById('chatPartnerStatus').textContent = `${ex.requesterTeaches} <-> ${ex.recipientTeaches}`;
  document.getElementById('chatHeaderActions').innerHTML = `
    <a href="/sessions.html?exchangeId=${encodeURIComponent(ex.id)}" class="btn btn-secondary btn-sm">Schedule Session</a>
  `;

  const input = document.getElementById('chatMessageInput');
  const sendBtn = document.getElementById('chatSendBtn');
  const canSend = currentUser.emailVerified && ex.status === 'accepted';
  input.disabled = !canSend;
  sendBtn.disabled = !canSend;
  if (ex.status === 'completed') {
    input.placeholder = 'Exchange completed (read-only message history)';
  } else if (!currentUser.emailVerified) {
    input.placeholder = 'Verify your email to send messages';
  } else {
    input.placeholder = `Message ${partnerName}...`;
  }

  if (unsubMessages) unsubMessages();
  if (unsubTyping) unsubTyping();

  const messagesScroll = document.getElementById('chatMessagesScroll');
  messagesScroll.innerHTML = `<div class="loading-state" style="border:none; background:transparent;">Loading message history...</div>`;

  const msgQ = query(
    collection(db, 'exchanges', exchangeId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(150)
  );
  unsubMessages = onSnapshot(
    msgQ,
    async (snap) => {
      if (snap.empty) {
        messagesScroll.innerHTML = `<div class="empty-state" style="border:none; background:transparent;"><p>No messages yet. Start your conversation with ${escapeHtml(partnerName)}!</p></div>`;
        return;
      }

      const docs = snap.docs;
      messagesScroll.innerHTML = docs
        .map((d) => {
          const m = d.data();
          const mine = m.senderId === currentUser.uid;
          const readByPartner = Array.isArray(m.readBy) && m.readBy.includes(partnerId);
          return `
            <div class="msg-bubble ${mine ? 'msg-mine' : 'msg-theirs'}">
              <div>${escapeHtml(m.text)}</div>
              <div class="msg-meta">
                <span>${escapeHtml(formatTimestamp(m.createdAt) || 'Sending...')}</span>
                ${mine ? `<span> · ${readByPartner ? 'Read' : 'Sent'}</span>` : ''}
              </div>
            </div>
          `;
        })
        .join('');
      messagesScroll.scrollTop = messagesScroll.scrollHeight;

      // Mark unread messages from partner as read
      for (const d of docs) {
        const m = d.data();
        if (m.senderId !== currentUser.uid && Array.isArray(m.readBy) && !m.readBy.includes(currentUser.uid)) {
          try {
            await updateDoc(doc(db, 'exchanges', exchangeId, 'messages', d.id), {
              readBy: [...m.readBy, currentUser.uid].slice(0, 2),
            });
          } catch {
            // Ignore transient race
          }
        }
      }
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `exchanges/${exchangeId}/messages`);
    }
  );

  // Presence & Typing indicator listener
  setTypingState(false, true);
  unsubTyping = onSnapshot(
    doc(db, 'exchanges', exchangeId, 'typing', partnerId),
    (snap) => {
      const typingEl = document.getElementById('chatTypingIndicator');
      const statusEl = document.getElementById('chatPartnerStatus');
      if (!snap.exists()) {
        typingEl.textContent = '';
        return;
      }
      const data = snap.data();
      statusEl.textContent = data.online
        ? `Online · ${ex.requesterTeaches} <-> ${ex.recipientTeaches}`
        : `${ex.requesterTeaches} <-> ${ex.recipientTeaches}`;
      typingEl.textContent = data.isTyping ? `${partnerName} is typing...` : '';
    },
    () => {
      // Typing doc may not exist yet
    }
  );
}

initProtectedPage((user) => {
  currentUser = user;
  const params = new URLSearchParams(window.location.search);
  const preselectId = params.get('exchangeId');

  const input = document.getElementById('chatMessageInput');
  input.addEventListener('input', () => {
    setTypingState(true, true);
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => setTypingState(false, true), 1800);
  });

  window.addEventListener('beforeunload', () => {
    setTypingState(false, false);
  });

  document.getElementById('chatComposerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !activeExchangeId || !activeExchange) return;
    if (!user.emailVerified) {
      showToast('Please verify your email before sending messages.', 'error');
      return;
    }

    input.value = '';
    setTypingState(false, true);

    try {
      const isReq = activeExchange.requesterId === user.uid;
      const myName = isReq ? activeExchange.requesterName : activeExchange.recipientName;
      const partnerId = isReq ? activeExchange.recipientId : activeExchange.requesterId;

      await addDoc(collection(db, 'exchanges', activeExchangeId, 'messages'), {
        exchangeId: activeExchangeId,
        senderId: user.uid,
        senderName: myName.slice(0, 80),
        text: text.slice(0, 2000),
        readBy: [user.uid],
        createdAt: serverTimestamp(),
      });

      // Notify recipient
      await addDoc(collection(db, 'notifications'), {
        recipientId: partnerId,
        senderId: user.uid,
        type: 'new_message',
        title: `New message from ${myName}`,
        body: text.slice(0, 200),
        link: `/messages.html?exchangeId=${activeExchangeId}`,
        relatedId: activeExchangeId,
        read: false,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      showToast(err.message || 'Could not send message.', 'error');
      handleFirestoreError(err, OperationType.CREATE, `exchanges/${activeExchangeId}/messages`);
    }
  });

  const exQ = query(
    collection(db, 'exchanges'),
    where('participantIds', 'array-contains', user.uid),
    limit(50)
  );
  onSnapshot(
    exQ,
    (snap) => {
      conversations = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((e) => e.status === 'accepted' || e.status === 'completed');

      for (const ex of conversations) {
        if (!unreadUnsubs.has(ex.id)) {
          const uq = query(collection(db, 'exchanges', ex.id, 'messages'), limit(50));
          const u = onSnapshot(uq, (mSnap) => {
            let count = 0;
            mSnap.forEach((md) => {
              const m = md.data();
              if (m.senderId !== user.uid && (!Array.isArray(m.readBy) || !m.readBy.includes(user.uid))) {
                count++;
              }
            });
            unreadCounts.set(ex.id, count);
            renderConversations();
          });
          unreadUnsubs.set(ex.id, u);
        }
      }

      renderConversations();
      if (!activeExchangeId && conversations.length > 0) {
        const target = preselectId && conversations.some((c) => c.id === preselectId)
          ? preselectId
          : conversations[0].id;
        selectConversation(target);
      }
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'exchanges');
    }
  );
});
