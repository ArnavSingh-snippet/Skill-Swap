export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

export function getInitials(name) {
  const clean = String(name || 'M').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'M';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

if (typeof document !== 'undefined') {
  document.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement && target.dataset.avatarFallback) {
        const span = document.createElement('span');
        span.className = target.dataset.avatarClass || 'avatar';
        span.setAttribute('aria-hidden', 'true');
        span.textContent = target.dataset.avatarFallback;
        target.replaceWith(span);
      }
    },
    true
  );
}

export function renderAvatarHtml(photoURL, name, large = false) {
  const safePhoto = safeUrl(photoURL);
  const cls = large ? 'avatar avatar-lg' : 'avatar';
  const initials = escapeHtml(getInitials(name));
  if (safePhoto) {
    return `<img class="${cls}" src="${escapeHtml(safePhoto)}" alt="${escapeHtml(name || 'User avatar')}" referrerpolicy="no-referrer" data-avatar-class="${cls}" data-avatar-fallback="${initials}" />`;
  }
  return `<span class="${cls}" aria-hidden="true">${initials}</span>`;
}

export function formatTimestamp(ts) {
  if (!ts) return '';
  let date;
  if (typeof ts?.toDate === 'function') {
    date = ts.toDate();
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    date = new Date(ts);
  } else if (ts?.seconds) {
    date = new Date(ts.seconds * 1000);
  } else {
    return '';
  }
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

let toastContainer = null;

export function showToast(message, type = 'info') {
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.className = 'toast-stack';
    toastContainer.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastContainer);
  }
  const el = document.createElement('div');
  el.className = `toast-item ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

export function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.add('open');
}

export function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.remove('open');
}

const THEME_STORAGE_KEY = 'skillswap-theme';

function getStoredTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function updateToggleButtons(theme) {
  const isDark = theme === 'dark';
  const iconSvg = isDark
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
  const label = isDark ? 'Light' : 'Dark';
  const ariaLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.innerHTML = `${iconSvg}<span>${label}</span>`;
    btn.setAttribute('aria-label', ariaLabel);
    btn.setAttribute('aria-pressed', String(isDark));
    btn.title = ariaLabel;
  });
}

export function applyTheme(theme) {
  const normalized = theme === 'dark' ? 'dark' : 'light';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = normalized;
    updateToggleButtons(normalized);
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage restriction
  }
  return normalized;
}

export function initThemeToggle() {
  if (typeof document === 'undefined') return;
  const current = getStoredTheme();
  document.documentElement.dataset.theme = current;

  const actionsContainer = document.querySelector('.header-actions');
  if (actionsContainer && !actionsContainer.querySelector('[data-theme-toggle]')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm theme-toggle-btn';
    btn.setAttribute('data-theme-toggle', 'true');
    const mobileBtn = actionsContainer.querySelector('#mobileMenuBtn');
    if (mobileBtn) {
      actionsContainer.insertBefore(btn, mobileBtn);
    } else {
      actionsContainer.appendChild(btn);
    }
  }

  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    if (btn.dataset.themeWired) return;
    btn.dataset.themeWired = 'true';
    btn.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
  });

  updateToggleButtons(current);
}

if (typeof document !== 'undefined') {
  applyTheme(getStoredTheme());
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initThemeToggle);
  } else {
    initThemeToggle();
  }
}
