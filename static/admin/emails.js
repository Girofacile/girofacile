// Super Admin › Email (14/12/2026): storico per utente, nuova email, automatiche, registro invii e invio a gruppi.
// Usa api(), escapeHtml(), showToast(), fmtDateTime() e adminPermission() della pagina.
(function(){
  const state = {user: null, presets: [], groupPresets: [], groups: [], logOffset: 0, searchTimer: null, logTimer: null};
  const $ = id => document.getElementById(id);
  const canSend = () => adminPermission('send_emails');
  const statusBadge = row => `<span class="gf-badge" data-status="${{sent: 'success', failed: 'danger', skipped: 'neutral'}[row.status] || 'neutral'}" data-dot>${escapeHtml(row.status_label)}</span>`;
  const planLabel = u => `${{trial: 'Prova', active: 'Attivo', expired: 'Scaduto', cancelled: 'Disattivato', past_due: 'Da pagare'}[u.plan_status] || u.plan_status} · ${escapeHtml((u.plan || '').replace(/^./, c => c.toUpperCase()))}`;
  const planStatus = u => ({trial: 'warning', active: 'success', expired: 'danger', cancelled: 'danger', past_due: 'warning'})[u.plan_status] || 'neutral';

  // Anteprima in una nuova scheda: l'email si vede esattamente come la riceve il destinatario.
  function openPreview(tab, subject, html){
    if(!tab) return showToast('Il browser ha bloccato la nuova scheda: consenti le finestre per questo sito', 'error');
    tab.document.open();
    tab.document.write(html.replace('<head>', `<head><title>${escapeHtml(subject || 'Anteprima email')}</title>`));
    tab.document.close();
  }

  async function loadEmailSection(){
    document.querySelectorAll('[data-email-send-only]').forEach(n => gfShow(n, canSend()));
    document.querySelectorAll('[data-email-smtp-only]').forEach(n => gfShow(n, adminPermission('manage_platform')));
    if(adminPermission('manage_platform')) loadPlatformSettings();
    await Promise.all([searchEmailUsers(true), loadEmailComposeOptions()]);
  }

  function searchEmailUsers(now){
    clearTimeout(state.searchTimer);
    return new Promise(resolve => {
      state.searchTimer = setTimeout(async () => {
        try{
          const q = $('email-user-search').value.trim();
          const rows = await api('/api/admin/emails/users?q=' + encodeURIComponent(q));
          if(!rows) return resolve();
          $('email-users-count').textContent = rows.length === 30 ? 'primi 30' : `${rows.length} ${rows.length === 1 ? 'trovato' : 'trovati'}`;
          $('email-user-list').innerHTML = rows.length ? rows.map(u => `<button type="button" class="gf-list-item" data-email-user="${u.id}"${state.user?.id === u.id ? ' aria-current="true"' : ''}>
              <span class="gf-list-item__main"><strong>${escapeHtml(u.company_name)}</strong><small>${escapeHtml(u.username)} · ${escapeHtml(u.email || 'senza email')}${u.customer_code ? ' · ' + escapeHtml(u.customer_code) : ''}</small></span>
              <span class="gf-badge" data-status="${planStatus(u)}">${planLabel(u)}</span></button>`).join('')
            : '<div class="gf-empty"><p>Nessun utente trovato.</p></div>';
        }catch(e){ showToast(e.message, 'error'); }
        resolve();
      }, now === true ? 0 : 250);
    });
  }

  async function selectEmailUser(id){
    try{
      const data = await api(`/api/admin/emails/users/${id}`);
      if(!data) return;
      state.user = data.user;
      document.querySelectorAll('[data-email-user]').forEach(b => Number(b.dataset.emailUser) === id ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
      const u = data.user, rows = data.history;
      $('email-history-title').textContent = 'Storico · ' + u.company_name;
      $('email-history-count').textContent = `${rows.length} email${data.failed ? ' · ' + data.failed + ' non inviate' : ''}`;
      const trial = u.plan_status === 'trial' && u.trial_ends_at ? ` · prova fino al ${new Date(u.trial_ends_at).toLocaleDateString('it-IT')}` : '';
      $('email-history').innerHTML = `<dl class="gf-details" data-layout="rows">
          <div class="gf-details__item"><dt>Azienda</dt><dd>${escapeHtml(u.company_name)}</dd></div>
          <div class="gf-details__item"><dt>Email</dt><dd>${escapeHtml(u.addresses.join(', ') || '—')}</dd></div>
          <div class="gf-details__item"><dt>Piano</dt><dd>${planLabel(u)}${trial}</dd></div></dl>`
        + (rows.length ? `<ul class="gf-list">${rows.map(r => `<li class="gf-list-item"><div class="gf-list-item__main"><strong>${escapeHtml(r.subject)}</strong>
            <small>${fmtDateTime(r.created_at)} · ${escapeHtml(r.automatic ? 'Automatica · ' + r.kind_label : r.kind_label)}${r.sent_by && !r.reconstructed ? ' · ' + escapeHtml(r.sent_by) : ''} · ${escapeHtml(r.to)}${r.reconstructed ? ' · ricostruita prima del registro' : ''}</small></div>
            <div class="gf-cluster">${statusBadge(r)}${r.has_body ? `<button class="gf-button" data-variant="ghost" data-size="sm" type="button" data-email-open="${r.id}">Apri</button>` : ''}</div></li>`).join('')}</ul>`
          : '<div class="gf-empty"><p>Nessuna email inviata a questo utente finora.</p></div>');
      $('email-to').value = `${u.company_name} · ${u.email || 'senza email'}`;
      $('email-send-btn').disabled = !u.email;
      await loadEmailComposeOptions(u.id);
    }catch(e){ showToast(e.message, 'error'); }
  }

  async function loadEmailComposeOptions(userId){
    try{
      const data = await api('/api/admin/emails/compose-options' + (userId ? '?user_id=' + userId : ''));
      if(!data) return;
      // Senza utente i modelli hanno {azienda} al posto del nome: sono quelli dell'invio a gruppi.
      state.presets = data.presets; state.groups = data.groups;
      if(!userId) state.groupPresets = data.presets;
      const fill = (id, presets) => {
        const keep = $(id).value;
        $(id).innerHTML = presets.map(p => `<option value="${p.key}">${escapeHtml(p.name)}</option>`).join('');
        if(keep && presets.some(p => p.key === keep)) $(id).value = keep;
      };
      fill('email-preset', state.presets);
      if(!userId) fill('email-group-preset', state.groupPresets);
      const group = $('email-group').value;
      $('email-group').innerHTML = data.groups.map(g => `<option value="${g.key}"${g.count ? '' : ' disabled'}>${escapeHtml(g.label)} (${g.count})</option>`).join('');
      if(group) $('email-group').value = group;
      if(userId && $('email-preset').value !== 'free') applyEmailPreset('email');
    }catch(e){ showToast(e.message, 'error'); }
  }

  function applyEmailPreset(prefix){
    const group = prefix !== 'email';
    const key = $(group ? 'email-group-preset' : 'email-preset').value;
    const preset = (group ? state.groupPresets : state.presets).find(p => p.key === key);
    if(!preset) return;
    $(prefix + '-subject').value = preset.subject;
    $(prefix + '-body').value = preset.body;
  }

  async function previewComposedEmail(prefix){
    const tab = window.open('', '_blank');
    try{
      const data = await api('/api/admin/emails/preview', {method: 'POST', body: JSON.stringify({
        subject: $(prefix + '-subject').value, body: $(prefix + '-body').value, user_id: prefix === 'email' ? state.user?.id : null})});
      if(data) openPreview(tab, data.subject, data.html);
    }catch(e){ tab?.close(); showToast(e.message, 'error'); }
  }

  async function sendUserEmail(test){
    if(!test && !state.user) return showToast('Scegli prima un utente', 'error');
    const subject = $('email-subject').value.trim(), body = $('email-body').value;
    if(!subject || !body.trim()) return showToast('Scrivi oggetto e testo dell’email', 'error');
    if(!test && !confirm(`Inviare «${subject}» a ${state.user.company_name} (${state.user.email})?`)) return;
    try{
      const result = await api('/api/admin/emails/send', {method: 'POST', body: JSON.stringify({user_id: state.user?.id, subject, body, test: !!test})});
      if(!result) return;
      showToast(test ? 'Prova inviata a ' + result.to : 'Email inviata a ' + result.to, 'success');
      if(!test){ $('email-preset').value = 'free'; $('email-subject').value = ''; $('email-body').value = ''; selectEmailUser(state.user.id); }
    }catch(e){ showToast(e.message, 'error'); }
  }

  async function sendGroupEmail(test){
    const subject = $('email-group-subject').value.trim(), body = $('email-group-body').value;
    if(!subject || !body.trim()) return showToast('Scrivi oggetto e testo dell’email', 'error');
    const group = state.groups.find(g => g.key === $('email-group').value);
    if(!test && (!group || !group.count)) return showToast('Nessuna azienda in questo gruppo', 'error');
    if(!test && !confirm(`Inviare «${subject}» a ${group.count} aziende (${group.label})? Non si può annullare.`)) return;
    try{
      const result = await api('/api/admin/emails/send', {method: 'POST', body: JSON.stringify(test ? {subject, body, test: true}
        : {group: group.key, confirm_count: group.count, subject, body})});
      if(!result) return;
      showToast(test ? 'Prova inviata a ' + result.to : `Invio a ${result.count} aziende avviato: lo trovi nel Registro invii`, 'success');
    }catch(e){ showToast(e.message, 'error'); loadEmailComposeOptions(state.user?.id); }
  }

  async function loadEmailOverview(){
    try{
      const data = await api('/api/admin/emails/overview');
      if(!data) return;
      const s = data.stats;
      const cell = (label, value, unit) => `<div class="gf-stat-strip__cell"><span class="gf-stat-strip__label">${label}</span><strong class="gf-stat-strip__value">${value}</strong><small class="gf-stat-strip__unit">${unit}</small></div>`;
      $('email-stats').innerHTML = cell('Inviate', s.sent, 'ultimi 30 giorni') + cell('Non inviate', s.failed, s.failed ? 'da controllare' : 'nessun problema')
        + cell('Automatiche attive', s.enabled, 'su ' + s.total) + cell('Scritte da te', s.manual, 'ultimi 30 giorni');
      $('email-auto-tbody').innerHTML = data.automatic.map(a => `<tr>
          <td data-label="Email"><strong>${escapeHtml(a.name)}</strong></td><td data-label="Quando parte">${escapeHtml(a.when)}</td>
          <td data-label="A chi">${escapeHtml(a.to)}</td><td data-label="Inviate (30 giorni)">${a.sent_30d}</td>
          <td data-label="Attiva">${a.locked ? '<span class="gf-badge" data-status="neutral">Sempre attiva</span>'
            : `<label class="gf-switch"><input type="checkbox" role="switch" aria-label="${escapeHtml(a.name)}" data-email-toggle="${a.kind}"${a.enabled ? ' checked' : ''}${canSend() ? '' : ' disabled'}></label>`}</td>
          <td data-label="Azioni"><div class="gf-cluster"><button class="gf-button" data-variant="secondary" data-size="sm" type="button" data-email-preview="${a.kind}">Anteprima</button>
            ${canSend() ? `<button class="gf-button" data-variant="ghost" data-size="sm" type="button" data-email-test="${a.kind}">Prova a me</button>` : ''}</div></td></tr>`).join('');
    }catch(e){ showToast(e.message, 'error'); }
  }

  async function toggleEmailAuto(input){
    const kind = input.dataset.emailToggle, enabled = input.checked;
    if(!enabled && !confirm('Spegnere questa email automatica? Finché resta spenta non partirà per nessuno.')){ input.checked = true; return; }
    try{
      await api(`/api/admin/emails/automatic/${kind}`, {method: 'PUT', body: JSON.stringify({enabled})});
      showToast(enabled ? 'Email automatica accesa' : 'Email automatica spenta', 'success');
      loadEmailOverview();
    }catch(e){ input.checked = !enabled; showToast(e.message, 'error'); }
  }

  async function previewAutoEmail(kind){
    const tab = window.open('', '_blank');
    try{
      const data = await api(`/api/admin/emails/automatic/${kind}/preview`);
      if(data) openPreview(tab, data.subject, data.html);
    }catch(e){ tab?.close(); showToast(e.message, 'error'); }
  }

  async function testAutoEmail(kind){
    try{
      const result = await api(`/api/admin/emails/automatic/${kind}/test`, {method: 'POST'});
      if(result) showToast('Prova inviata a ' + result.to, 'success');
    }catch(e){ showToast(e.message, 'error'); }
  }

  function loadEmailLogSoon(){ clearTimeout(state.logTimer); state.logTimer = setTimeout(() => loadEmailLog(true), 300); }

  async function loadEmailLog(reset){
    if(reset) state.logOffset = 0;
    try{
      const params = new URLSearchParams({q: $('email-log-q').value.trim(), kind: $('email-log-kind').value,
        status: $('email-log-status').value, limit: 50, offset: state.logOffset});
      const data = await api('/api/admin/emails/log?' + params);
      if(!data) return;
      const html = data.items.map(r => `<tr>
          <td data-label="Data">${fmtDateTime(r.created_at)}</td><td data-label="Destinatario">${escapeHtml(r.to)}</td>
          <td data-label="Tipo">${escapeHtml(r.kind_label)}${r.reconstructed ? '<br><small class="gf-muted">ricostruita prima del registro</small>' : ''}</td><td data-label="Oggetto">${escapeHtml(r.subject)}</td>
          <td data-label="Esito">${statusBadge(r)}</td>
          <td data-label="Azioni"><div class="gf-cluster">${r.has_body ? `<button class="gf-button" data-variant="ghost" data-size="sm" type="button" data-email-open="${r.id}">Apri</button>` : ''}
            ${r.status === 'failed' && r.has_body && canSend() ? `<button class="gf-button" data-variant="secondary" data-size="sm" type="button" data-email-resend="${r.id}">Reinvia</button>` : ''}
            ${r.status === 'failed' && !r.has_body ? '<span class="gf-muted">Contiene un link personale: rifai l’operazione</span>' : ''}</div></td></tr>`).join('');
      $('email-log-tbody').innerHTML = (reset ? '' : $('email-log-tbody').innerHTML) + (html || (reset ? '<tr><td colspan="6"><div class="gf-empty"><p>Nessuna email con questi filtri.</p></div></td></tr>' : ''));
      state.logOffset += data.items.length;
      $('email-log-count').textContent = `${data.total} email`;
      gfShow('email-log-more', state.logOffset < data.total);
    }catch(e){ showToast(e.message, 'error'); }
  }

  async function openLogEmail(id){
    const tab = window.open('', '_blank');
    try{
      const data = await api(`/api/admin/emails/log/${id}`);
      if(data?.html) openPreview(tab, data.subject, data.html); else tab?.close();
    }catch(e){ tab?.close(); showToast(e.message, 'error'); }
  }

  async function resendLogEmail(id){
    if(!confirm('Reinviare questa email allo stesso destinatario?')) return;
    try{
      await api(`/api/admin/emails/log/${id}/resend`, {method: 'POST'});
      showToast('Email reinviata', 'success');
      loadEmailLog(true);
    }catch(e){ showToast(e.message, 'error'); }
  }

  document.addEventListener('click', event => {
    const el = event.target.closest('[data-email-user],[data-email-open],[data-email-resend],[data-email-preview],[data-email-test]');
    if(!el) return;
    if(el.dataset.emailUser) selectEmailUser(Number(el.dataset.emailUser));
    else if(el.dataset.emailOpen) openLogEmail(el.dataset.emailOpen);
    else if(el.dataset.emailResend) resendLogEmail(el.dataset.emailResend);
    else if(el.dataset.emailPreview) previewAutoEmail(el.dataset.emailPreview);
    else if(el.dataset.emailTest) testAutoEmail(el.dataset.emailTest);
  });
  document.addEventListener('change', event => { if(event.target.matches('[data-email-toggle]')) toggleEmailAuto(event.target); });

  Object.assign(window, {loadEmailSection, searchEmailUsers, selectEmailUser, loadEmailComposeOptions, applyEmailPreset,
    previewComposedEmail, sendUserEmail, sendGroupEmail, loadEmailOverview, loadEmailLog, loadEmailLogSoon});
})();
