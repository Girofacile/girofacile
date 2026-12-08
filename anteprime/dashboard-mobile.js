/* Solo per le anteprime della dashboard su telefono: dati d'esempio, nessuna chiamata al server.
   Ogni variante chiama GFAnteprima.init({sheet:'list'|'tiles'|'compact', account:true|false}). */
(function(){
  'use strict';
  const doc = document;
  const icon = name => window.GFShell ? GFShell.icon(name) : doc.createElement('span');
  const el = (tag, cls, text) => { const n = doc.createElement(tag); if(cls) n.className = cls; if(text != null) n.textContent = text; return n; };

  // Gruppi della barra in basso: stesse voci e stesso ordine del menu laterale della dashboard.
  const GROUPS = {
    attivita: {title:'Attività', text:'Ordini, report e archivio dei giri', items:[
      {id:'ordini', label:'Ordini', text:'Consegne da pianificare e stato degli ordini', icon:'orders', count:3},
      {id:'bozze', label:'Giri in bozza', text:'Giri preparati e non ancora confermati', icon:'document', count:2},
      {id:'report', label:'Report', text:'Km, tempi e consegne riuscite', icon:'report'},
      {id:'storico', label:'Storico', text:'Giri completati, firme e foto', icon:'history'}
    ]},
    persone: {title:'Persone', text:'Clienti, agenti e collaboratori', items:[
      {id:'clienti', label:'Clienti', text:'Indirizzi, orari di consegna e note', icon:'customers'},
      {id:'agenti', label:'Agenti', text:'Agenti di vendita e i loro clienti', icon:'user'},
      {id:'collaboratori', label:'Collaboratori', text:'Chi accede al gestionale e cosa può fare', icon:'user'}
    ]},
    risorse: {title:'Risorse', text:'Depositi, mezzi e autisti', items:[
      {id:'depositi', label:'Depositi', text:'Punti di partenza e di rientro', icon:'deposit'},
      {id:'mezzi', label:'Mezzi', text:'Furgoni, targhe e portata', icon:'truck'},
      {id:'autisti', label:'Autisti', text:'Patenti, turni e disponibilità', icon:'driver'}
    ]},
    altro: {title:'Altro', text:'Azienda, chat e impostazioni', items:[
      {id:'company', label:'Azienda', text:'Dati aziendali, sede e fatturazione', icon:'company'},
      {id:'chat-autisti', label:'Chat autisti', text:'Messaggi con gli autisti in giro', icon:'chat', count:1},
      {id:'supporto', label:'Supporto', text:'Scrivi all’assistenza GiroFacile', icon:'support'},
      {id:'settings', label:'Impostazioni', text:'Firma, foto, notifiche e account', icon:'settings'}
    ], extra:true}
  };
  const LABELS = {dashboard:'Dashboard', 'giri-in-corso':'Giri in corso', 'giri-programmati':'Giri programmati'};
  Object.values(GROUPS).forEach(g => g.items.forEach(i => { LABELS[i.id] = i.label; }));
  const GROUP_OF = {};
  Object.entries(GROUPS).forEach(([key,g]) => g.items.forEach(i => { GROUP_OF[i.id] = key; }));
  GROUP_OF['giri-in-corso'] = GROUP_OF['giri-programmati'] = 'dashboard';

  let options = {sheet:'list'};
  let openGroup = null;

  function countBadge(n){ const b = el('span','gf-badge',String(n)); b.dataset.status = 'info'; return b; }

  function itemRow(item){
    const row = el('button','gf-list-item');
    row.type = 'button';
    row.dataset.go = item.id;
    const ic = el('span','gf-stat-card__icon'); ic.setAttribute('aria-hidden','true'); ic.appendChild(icon(item.icon));
    const main = el('span','gf-list-item__main');
    main.appendChild(el('strong',null,item.label));
    if(options.sheet !== 'compact') main.appendChild(el('small',null,item.text));
    row.append(ic, main);
    if(item.count) row.appendChild(countBadge(item.count));
    const arrow = el('span','gf-muted','›'); arrow.setAttribute('aria-hidden','true');
    row.appendChild(arrow);
    return row;
  }

  function itemTile(item){
    const card = el('button','gf-card');
    card.type = 'button';
    card.dataset.variant = 'standard';
    card.dataset.go = item.id;
    const wrap = el('span','gf-stack'); wrap.dataset.gap = 'sm';
    const top = el('span','gf-cluster'); top.dataset.justify = 'between';
    const ic = el('span','gf-stat-card__icon'); ic.setAttribute('aria-hidden','true'); ic.appendChild(icon(item.icon));
    top.appendChild(ic);
    if(item.count) top.appendChild(countBadge(item.count));
    wrap.append(top, el('strong',null,item.label), el('small','gf-muted',item.text));
    card.appendChild(wrap);
    return card;
  }

  // Nel pannello blu: stessa card «Passa a …» e stesso piè di pagina della sidebar.
  function extraNav(){
    const box = el('div','gf-stack'); box.dataset.gap = 'md';
    const up = el('section','gf-sidebar-upgrade'); up.setAttribute('aria-label','Piano successivo');
    const btn = el('button','gf-sidebar-upgrade__action'); btn.type = 'button';
    const ic = el('span','gf-sidebar-upgrade__icon'); ic.setAttribute('aria-hidden','true');
    ic.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-.68 1-2c.56-1.65 2-1 2-1"/><path d="M12 15v5s.68-.55 2-1c1.65-.56 1-2 1-2"/></svg>';
    btn.append(ic, el('span','gf-sidebar-upgrade__title','Passa a Business'), el('span','gf-sidebar-upgrade__text','Più mezzi, firma, foto ed e-commerce.'));
    up.appendChild(btn);
    const foot = el('div','gf-sidebar__footer');
    foot.appendChild(el('span',null,'© 2026 GiroFacile · v3.11.0'));
    const links = el('div','gf-sidebar__links');
    [['Privacy','/privacy-policy'],['Termini','/termini-condizioni'],['Cookie','/cookie-policy']].forEach(([t,h]) => { const a = el('a',null,t); a.href = h; links.appendChild(a); });
    foot.appendChild(links);
    box.append(up, foot);
    return box;
  }

  function extraBlock(){
    if(options.tone === 'nav') return extraNav();
    const box = el('div','gf-stack'); box.dataset.gap = 'md';
    const notice = el('div','gf-notice');
    const ni = el('span','gf-notice__icon'); ni.setAttribute('aria-hidden','true'); ni.appendChild(icon('report'));
    const nb = el('div','gf-notice__body');
    nb.append(el('strong','gf-notice__title','Passa a Business'), el('span','gf-notice__text','Più mezzi, firma, foto ed e-commerce.'));
    const nbtn = el('button','gf-button','Scopri'); nbtn.type = 'button'; nbtn.dataset.variant = 'secondary'; nbtn.dataset.size = 'sm';
    notice.append(ni, nb, nbtn);
    const legal = el('p','gf-muted');
    legal.append('© 2026 GiroFacile · v3.11.0 · ');
    [['Privacy','/privacy-policy'],['Termini','/termini-condizioni'],['Cookie','/cookie-policy']].forEach(([t,h],i) => {
      if(i) legal.append(' · ');
      const a = el('a',null,t); a.href = h; legal.appendChild(a);
    });
    box.append(notice, legal);
    return box;
  }

  function accountRow(){
    const row = el('button','gf-list-item'); row.type = 'button'; row.dataset.go = 'settings';
    const av = el('span','gf-avatar','SI'); av.dataset.tone = '5'; av.setAttribute('aria-hidden','true');
    const main = el('span','gf-list-item__main');
    main.append(el('strong',null,'SUPERMERCATI IORIO'), el('small',null,'Amministratore · profilo e uscita'));
    const arrow = el('span','gf-muted','›'); arrow.setAttribute('aria-hidden','true');
    row.append(av, main, arrow);
    return row;
  }

  function openSheet(key){
    const g = GROUPS[key]; if(!g) return;
    openGroup = key;
    const overlay = doc.getElementById('sheet');
    doc.getElementById('sheetTitle').textContent = g.title;
    doc.getElementById('sheetText').textContent = g.text;
    const body = doc.getElementById('sheetBody');
    body.textContent = '';
    if(key === 'altro' && options.account) body.appendChild(accountRow());
    if(options.sheet === 'tiles'){
      const grid = el('div','gf-grid'); grid.dataset.cols = '2';
      g.items.forEach(i => grid.appendChild(itemTile(i)));
      body.appendChild(grid);
    }else{
      const list = el('div','gf-list');
      g.items.forEach(i => list.appendChild(itemRow(i)));
      body.appendChild(list);
    }
    if(g.extra) body.appendChild(extraBlock());
    overlay.classList.remove('gf-hidden');
    doc.querySelectorAll('[data-sheet-open]').forEach(b => b.setAttribute('aria-expanded', String(b.dataset.sheetOpen === key)));
    overlay.querySelector('.gf-modal').focus();
  }

  function closeSheet(){
    doc.getElementById('sheet').classList.add('gf-hidden');
    doc.querySelectorAll('[data-sheet-open]').forEach(b => b.setAttribute('aria-expanded','false'));
    if(openGroup){ const b = doc.querySelector(`[data-sheet-open="${openGroup}"]`); if(b) b.focus(); }
    openGroup = null;
  }

  // Pagine interne: stesso schema per tutte (ritorno, titolo, azione, numeri, elenchi a schede).
  function statCell(s){
    const c = el('div','gf-stat-strip__cell');
    const ic = el('span','gf-stat-strip__icon'); ic.dataset.tone = s.tone; ic.setAttribute('aria-hidden','true'); ic.appendChild(icon(s.icon));
    const v = el('strong','gf-stat-strip__value',s.value); if(s.text) v.dataset.kind = 'text';
    c.append(ic, el('span','gf-stat-strip__label',s.label), v);
    if(s.unit) c.appendChild(el('small','gf-stat-strip__unit',s.unit));
    return c;
  }
  function rowItem(r){
    const row = el('button','gf-list-item'); row.type = 'button'; row.dataset.align = 'top';
    if(r.status) row.dataset.status = r.status;
    if(r.avatar){ const a = el('span','gf-avatar',r.avatar); a.dataset.tone = r.tone || '1'; a.setAttribute('aria-hidden','true'); row.appendChild(a); }
    const main = el('span','gf-list-item__main');
    main.appendChild(el('strong',null,r.title));
    if(r.text) main.appendChild(el('small',null,r.text));
    row.appendChild(main);
    if(r.badge){ const b = el('span','gf-badge',r.badge.text); b.dataset.status = r.badge.status; row.appendChild(b); }
    else { const arrow = el('span','gf-muted','›'); arrow.setAttribute('aria-hidden','true'); row.appendChild(arrow); }
    return row;
  }
  function section(s){
    const panel = el('section','gf-panel');
    const head = el('header','gf-panel__header'); head.appendChild(el('h3','gf-panel__title',s.title));
    if(s.rows && !s.kind) head.appendChild(Object.assign(el('span','gf-badge',String(s.rows.length)),{}));
    if(head.lastChild.classList.contains('gf-badge')) head.lastChild.dataset.status = 'neutral';
    panel.appendChild(head);
    if(s.kind === 'details'){
      const body = el('div','gf-panel__body'); const dl = el('dl','gf-details'); dl.dataset.layout = 'rows';
      s.rows.forEach(([k,v]) => { const it = el('div','gf-details__item'); it.append(el('dt',null,k), el('dd',null,v)); dl.appendChild(it); });
      body.appendChild(dl); panel.appendChild(body);
    }else if(s.kind === 'settings'){
      const body = el('div','gf-panel__body');
      s.rows.forEach(([t,d,on]) => {
        const st = el('div','gf-setting'); const copy = el('div','gf-setting__copy'); copy.append(el('strong',null,t), el('p',null,d));
        const ctl = el('div','gf-setting__control'); const lab = el('label','gf-switch'); const inp = el('input'); inp.type = 'checkbox'; inp.setAttribute('role','switch'); inp.checked = !!on; inp.setAttribute('aria-label',t);
        lab.append(inp, el('span','gf-muted',on ? 'Attiva' : 'Disattiva')); ctl.appendChild(lab); st.append(copy, ctl); body.appendChild(st);
      });
      panel.appendChild(body);
    }else if(s.kind === 'chat'){
      const chat = el('div','gf-chat'); const msgs = el('div','gf-chat__messages');
      s.messages.forEach(([t,who,me]) => { const m = el('div','gf-message'); if(me) m.dataset.from = 'me'; m.append(el('span','gf-message__bubble',t), el('small',null,who)); msgs.appendChild(m); });
      const form = el('form','gf-chat__composer'); const inp = el('input','gf-input'); inp.placeholder = 'Scrivi un messaggio'; inp.setAttribute('aria-label','Scrivi un messaggio');
      const send = el('button','gf-button','Invia'); send.type = 'button'; send.dataset.variant = 'primary'; form.append(inp, send);
      chat.append(msgs, form); panel.appendChild(chat);
    }else{
      const list = el('div','gf-list'); s.rows.forEach(r => list.appendChild(rowItem(r))); panel.appendChild(list);
    }
    return panel;
  }
  function renderPage(id, page){
    const data = (window.GF_PAGES || {})[id];
    page.textContent = '';
    const back = el('div'); const bb = el('button','gf-button','‹ Torna alla dashboard'); bb.type = 'button'; bb.dataset.variant = 'secondary'; bb.dataset.size = 'sm'; bb.dataset.go = 'dashboard'; back.appendChild(bb);
    page.appendChild(back);
    const head = el('div','gf-cluster'); head.dataset.justify = 'between';
    const titles = el('div'); titles.append(el('h2','gf-title',data ? data.title : LABELS[id]));
    if(data && data.text) titles.appendChild(el('p','gf-muted',data.text));
    head.appendChild(titles);
    if(data && data.action){ const a = el('button','gf-button',data.action); a.type = 'button'; a.dataset.variant = 'primary'; head.appendChild(a); }
    page.appendChild(head);
    if(!data) return;
    if(data.segmented){
      const seg = el('div','gf-segmented'); seg.setAttribute('role','group'); seg.setAttribute('aria-label','Periodo');
      data.segmented.forEach((t,i) => { const b = el('button',null,t); b.type = 'button'; b.setAttribute('aria-pressed', String(i === 1)); seg.appendChild(b); });
      page.appendChild(seg);
    }
    if(data.search){ const s = el('input','gf-input'); s.type = 'search'; s.placeholder = data.search; s.setAttribute('aria-label',data.search); page.appendChild(s); }
    if(data.stats){ const strip = el('div','gf-stat-strip'); strip.dataset.icons = 'side'; strip.setAttribute('aria-label','Riepilogo'); data.stats.forEach(s => strip.appendChild(statCell(s))); page.appendChild(strip); }
    data.sections.forEach(s => page.appendChild(section(s)));
  }

  function go(id){
    closeSheet();
    const home = doc.getElementById('home'), page = doc.getElementById('page');
    const title = doc.getElementById('pageTitle');
    if(title) title.textContent = LABELS[id] || 'Dashboard';
    const key = id === 'dashboard' ? 'dashboard' : GROUP_OF[id];
    doc.querySelectorAll('.gf-bottom-nav__item').forEach(b => {
      if((b.dataset.go === 'dashboard' && key === 'dashboard') || b.dataset.sheetOpen === key) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    });
    if(id === 'dashboard'){ home.classList.remove('gf-hidden'); page.classList.add('gf-hidden'); window.scrollTo(0,0); return; }
    home.classList.add('gf-hidden');
    page.classList.remove('gf-hidden');
    renderPage(id, page);
    window.scrollTo(0,0);
  }

  function init(opts){
    options = Object.assign(options, opts || {});
    doc.addEventListener('click', event => {
      const t = event.target.closest('[data-go],[data-sheet-open],[data-sheet-close],[data-tab]');
      if(!t) { if(event.target.id === 'sheet') closeSheet(); return; }
      if(t.dataset.sheetClose !== undefined) closeSheet();
      else if(t.dataset.sheetOpen) (openGroup === t.dataset.sheetOpen ? closeSheet() : openSheet(t.dataset.sheetOpen));
      else if(t.dataset.go) go(t.dataset.go);
      else if(t.dataset.tab){
        const group = t.closest('[role="group"]');
        group.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === t)));
        doc.querySelectorAll('[data-tab-panel]').forEach(p => p.classList.toggle('gf-hidden', p.dataset.tabPanel !== t.dataset.tab));
      }
    });
    doc.addEventListener('keydown', event => { if(event.key === 'Escape' && openGroup) closeSheet(); });
    // Icone delle voci scritte nella pagina (barra in basso, intestazione, stati vuoti).
    doc.querySelectorAll('[data-icon]').forEach(n => n.prepend(icon(n.dataset.icon)));
  }

  window.GFAnteprima = {init, go, openSheet, closeSheet};
})();
