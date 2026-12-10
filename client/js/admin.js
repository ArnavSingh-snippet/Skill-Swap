import { initProtectedPage } from './authGuard.js';
import { apiRequest } from './api.js';
import { escapeHtml, formatTimestamp, showToast } from './ui.js';

async function loadAdminData() {
  const gate = document.getElementById('adminAccessGate');
  const workspace = document.getElementById('adminWorkspace');
  gate.innerHTML = `<div class="loading-state">Verifying administrator permissions...</div>`;

  try {
    const data = await apiRequest('/api/admin/overview');
    gate.innerHTML = '';
    workspace.style.display = 'block';

    const s = data.stats;
    document.getElementById('adminStatsGrid').innerHTML = `
      <div class="surface-card-compact">
        <div class="meta-line"><span>Total Members</span></div>
        <div class="page-title tabular-nums">${s.totalUsers}</div>
        <div class="form-hint">${s.activeUsers} active · ${s.suspendedUsers} restricted</div>
      </div>
      <div class="surface-card-compact">
        <div class="meta-line"><span>Exchanges</span></div>
        <div class="page-title tabular-nums">${s.totalExchanges}</div>
        <div class="form-hint">${s.activeExchanges} active · ${s.completedExchanges} completed</div>
      </div>
      <div class="surface-card-compact">
        <div class="meta-line"><span>Sessions</span></div>
        <div class="page-title tabular-nums">${s.totalSessions}</div>
        <div class="form-hint">${s.onlineSessions} online · ${s.offlineSessions} offline</div>
      </div>
      <div class="surface-card-compact">
        <div class="meta-line"><span>Open Reports</span></div>
        <div class="page-title tabular-nums">${s.openReports}</div>
        <div class="form-hint">${s.totalReviews} verified reviews</div>
      </div>
    `;

    // Users table
    const usersBody = document.getElementById('adminUsersTbody');
    usersBody.innerHTML = (data.users || [])
      .map(
        (u) => `
      <tr>
        <td><strong>${escapeHtml(u.displayName)}</strong><div class="mono" style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(u.uid)}</div></td>
        <td>${escapeHtml(u.generalLocation || '—')}</td>
        <td>${escapeHtml((u.teachSkillNames || []).join(', ') || '—')}</td>
        <td><span class="status-label status-${escapeHtml(u.accountStatus || 'active')}">${escapeHtml(u.accountStatus || 'active')}</span></td>
        <td>
          <div style="display:flex; gap:6px;">
            ${u.accountStatus !== 'active' ? `<button type="button" class="btn btn-secondary btn-sm" data-mod-uid="${escapeHtml(u.uid)}" data-mod-status="active">Activate</button>` : ''}
            ${u.accountStatus !== 'suspended' ? `<button type="button" class="btn btn-danger btn-sm" data-mod-uid="${escapeHtml(u.uid)}" data-mod-status="suspended">Suspend</button>` : ''}
          </div>
        </td>
      </tr>
    `
      )
      .join('') || '<tr><td colspan="5">No users found.</td></tr>';

    usersBody.querySelectorAll('[data-mod-uid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-mod-uid');
        const accountStatus = btn.getAttribute('data-mod-status');
        btn.disabled = true;
        try {
          await apiRequest(`/api/admin/users/${encodeURIComponent(uid)}/status`, {
            method: 'POST',
            body: JSON.stringify({
              accountStatus,
              reason: `Moderator set account status to ${accountStatus}`,
            }),
          });
          showToast(`User account updated to ${accountStatus}.`, 'success');
          await loadAdminData();
        } catch (err) {
          showToast(err.message || 'Moderation action failed.', 'error');
          btn.disabled = false;
        }
      });
    });

    // Reports table
    const reportsBody = document.getElementById('adminReportsTbody');
    reportsBody.innerHTML = (data.reports || [])
      .map(
        (r) => `
      <tr>
        <td><strong>${escapeHtml(r.reason)}</strong></td>
        <td class="mono">${escapeHtml(r.reportedUserId)}</td>
        <td>${escapeHtml(r.details)}</td>
        <td><span class="status-label status-${escapeHtml(r.status)}">${escapeHtml(r.status)}</span></td>
        <td>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-primary btn-sm" data-rep-id="${escapeHtml(r.id)}" data-rep-status="resolved">Resolve</button>
            <button type="button" class="btn btn-secondary btn-sm" data-rep-id="${escapeHtml(r.id)}" data-rep-status="dismissed">Dismiss</button>
          </div>
        </td>
      </tr>
    `
      )
      .join('') || '<tr><td colspan="5">No safety reports submitted.</td></tr>';

    reportsBody.querySelectorAll('[data-rep-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-rep-id');
        const status = btn.getAttribute('data-rep-status');
        btn.disabled = true;
        try {
          await apiRequest(`/api/admin/reports/${encodeURIComponent(id)}`, {
            method: 'POST',
            body: JSON.stringify({ status, adminNotes: `Marked ${status} from Admin Console` }),
          });
          showToast(`Report ${status}.`, 'success');
          await loadAdminData();
        } catch (err) {
          showToast(err.message || 'Could not update report.', 'error');
          btn.disabled = false;
        }
      });
    });

    // Exchanges table
    document.getElementById('adminExchangesTbody').innerHTML = (data.exchanges || [])
      .slice(0, 30)
      .map(
        (ex) => `
      <tr>
        <td>${escapeHtml(ex.requesterName)} &harr; ${escapeHtml(ex.recipientName)}</td>
        <td>${escapeHtml(ex.requesterTeaches)} / ${escapeHtml(ex.recipientTeaches)}</td>
        <td class="mono">${ex.matchScore ?? 0}%</td>
        <td><span class="status-label status-${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span></td>
      </tr>
    `
      )
      .join('') || '<tr><td colspan="4">No exchanges recorded.</td></tr>';

    // Audit log table
    document.getElementById('adminAuditTbody').innerHTML = (data.auditLogs || [])
      .map(
        (l) => `
      <tr>
        <td class="mono">${escapeHtml(formatTimestamp(l.createdAt))}</td>
        <td>${escapeHtml(l.actorEmail)}</td>
        <td class="mono">${escapeHtml(l.action)}</td>
        <td class="mono">${escapeHtml(l.targetType)}:${escapeHtml(l.targetId)}</td>
        <td>${escapeHtml(l.details)}</td>
      </tr>
    `
      )
      .join('') || '<tr><td colspan="5">No audit entries yet.</td></tr>';
  } catch (err) {
    workspace.style.display = 'none';
    gate.innerHTML = `
      <div class="alert-banner alert-danger">
        <span><strong>Access Denied:</strong> ${escapeHtml(err.message || 'Administrator privileges are required to view this console.')}</span>
      </div>
    `;
  }
}

initProtectedPage(async () => {
  document.getElementById('refreshAdminBtn')?.addEventListener('click', loadAdminData);
  await loadAdminData();
});
