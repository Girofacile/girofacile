/* Ordini su telefono (variante A, approvata l'8 dicembre 2026).
   Solo presentazione: ricerca, stati e filtri scrivono negli stessi campi del computer e
   richiamano GFOrders; la selezione usa la stessa casella di GFOrderPlanning; «Apri» è GFOrders.open.
   I testi degli ordini arrivano da fuori: sempre passati da esc(). */
(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const icon=d=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const CHECK=icon('M5 12.5l4.5 4.5L19 7'), CHEVRON=icon('M9 6l6 6-6 6');
  // Numeri degli stati presenti nei conteggi della pagina (gli altri stati non hanno un numero).
  const metricOf={'':'arrivati',da_pianificare:'da_pianificare',assegnato:'assegnato',annullato:'annullato'};
  let moved=null;

  function initials(name){
    const words=String(name||'').replace(/[^\p{L}\p{N}\s]/gu,' ').split(/\s+/).filter(Boolean);
    return ((words[0]?.[0]||'?')+(words[1]?.[0]||'')).toUpperCase();
  }
  function tone(text){
    let h=0;for(const c of String(text||''))h=(h*31+c.codePointAt(0))>>>0;
    return h%6+1;
  }
  const keyOf=d=>`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  function dayKey(value){return value?keyOf(new Date(value+'Z')):'';}
  function dayLabel(value){
    if(!value)return {title:'Senza data',sub:''};
    const d=new Date(value+'Z'), today=new Date(), yesterday=new Date();
    yesterday.setDate(today.getDate()-1);
    const long=new Intl.DateTimeFormat('it-IT',{weekday:'long',day:'numeric',month:'long'}).format(d);
    if(keyOf(d)===keyOf(today))return {title:'Oggi',sub:long};
    if(keyOf(d)===keyOf(yesterday))return {title:'Ieri',sub:long};
    return {title:long.charAt(0).toUpperCase()+long.slice(1),sub:''};
  }
  function accessBadges(o){
    return (o.ztl_notice?'<span class="gf-badge" data-kind="ztl" title="Attenzione: cliente in zona ZTL">ZTL</span>':'')+
      (o.pedestrian_area?'<span class="gf-badge" data-status="warning" title="Attenzione: cliente in area pedonale">Area pedonale</span>':'');
  }
  function card(o,h){
    const selectable=window.GFOrderPlanning?.checkbox(o)||'';
    const selected=!!window.GFOrderPlanning?.isSelected(o.id);
    const name=h.display(o.recipient_name);
    const parts=[esc(o.number),
      o.packages==null?'— colli':gfCount(o.packages,'collo','colli'),
      (o.weight_kg==null?'—':gfDecimal(o.weight_kg))+' kg'];
    return `<li class="gf-order-card"${selected?' data-selected':''}>`+
      (selectable?`<label class="gf-order-card__check">${selectable}<span aria-hidden="true">${CHECK}</span></label>`:'')+
      `<span class="gf-avatar" data-tone="${tone(o.recipient_name)}" aria-hidden="true">${esc(initials(name))}</span>`+
      `<button type="button" class="gf-order-card__main" onclick="GFOrders.open(${Number(o.id)})" aria-label="Apri ordine ${esc(o.number)}">`+
      `<strong>${esc(name)}</strong><small>${esc(h.display(o.delivery_address))}</small><small>${parts.join(' · ')}</small>`+
      `<span class="gf-order-card__tags">${h.statusBadge(o.status,o.address_problem)}${accessBadges(o)}</span></button>`+
      `<span class="gf-order-card__side">${CHEVRON}</span></li>`;
  }
  function renderStatus(metrics){
    const box=el('ordersMobileStatus'), select=el('ordersStatus');
    if(!box||!select)return;
    box.innerHTML=[...select.options].map(option=>{
      const key=metricOf[option.value], count=key&&metrics?Number(metrics[key]||0):null;
      const label=option.value?option.textContent:'Tutti';
      return `<button class="gf-chip" type="button" aria-pressed="${option.value===select.value}" onclick="GFOrdersMobile.status(${JSON.stringify(option.value).replace(/"/g,'&quot;')})">${esc(label)}${count===null?'':` <span class="gf-chip__count">${count}</span>`}</button>`;
    }).join('');
  }
  // Filtri diversi da quelli predefiniti (lo stato si vede già nelle pillole).
  function activeFilters(){
    let n=0;
    if(el('ordersSource')?.value)n++;
    if(el('ordersFrom')?.value)n++;
    if(el('ordersTo')?.value)n++;
    if(el('ordersSort')&&el('ordersSort').value!=='received_at')n++;
    if(el('ordersDirection')&&el('ordersDirection').value!=='desc')n++;
    return n;
  }
  function syncControls(){
    const button=el('ordersMobileFilters'), n=activeFilters();
    if(button){if(n)button.dataset.count=String(n);else delete button.dataset.count;}
    const search=el('ordersMobileSearch'), desktop=el('ordersSearch');
    if(search&&desktop&&document.activeElement!==search&&search.value!==desktop.value)search.value=desktop.value;
    // Stessi permessi dei pulsanti del computer.
    const newBtn=el('ordersMobileNew'), importBtn=el('ordersMobileImport');
    if(newBtn)newBtn.hidden=!!el('ordersNew')?.hidden;
    if(importBtn)importBtn.hidden=!!el('ordersImport')?.hidden;
  }
  function render(data,h){
    const list=el('ordersMobileList');
    if(!list||!data)return;
    renderStatus(data.metrics);
    syncControls();
    if(!data.items.length){
      list.innerHTML='<div class="gf-empty"><p><strong>Nessun ordine trovato</strong></p><p>Crea un ordine oppure modifica la ricerca e i filtri.</p></div>';
      return;
    }
    const groups=[];
    for(const o of data.items){
      const key=dayKey(o.received_at), last=groups[groups.length-1];
      if(last&&last.key===key)last.items.push(o);else groups.push({key,first:o.received_at,items:[o]});
    }
    list.innerHTML='<div class="gf-stack" data-gap="sm">'+groups.map(g=>{
      const day=dayLabel(g.first);
      const sub=[day.sub,gfCount(g.items.length,'ordine','ordini')].filter(Boolean).join(' · ');
      return `<div class="gf-section-title"><h2>${esc(day.title)}</h2><span class="gf-muted">${esc(sub)}</span></div>`+
        `<ul class="gf-order-list">${g.items.map(o=>card(o,h)).join('')}</ul>`;
    }).join('')+'</div>';
  }
  function search(value){
    const desktop=el('ordersSearch');
    if(!desktop)return;
    desktop.value=value;
    GFOrders.search();
  }
  function status(value){
    const select=el('ordersStatus');
    if(!select)return;
    select.value=value;
    GFOrders.load(true);
  }
  // Pannelli dal basso. Il pannello dei filtri ospita i campi veri del computer (ordinamento e filtri
  // avanzati), spostati e poi rimessi al loro posto alla chiusura: stessi id, stessi gestori.
  function openSheet(id){
    const sheet=el(id);
    if(!sheet)return;
    sheet.hidden=false;
    sheet.querySelector('button')?.focus();
  }
  function openAdd(){close();syncControls();openSheet('ordersAddSheet');}
  function openFilters(){
    close();
    const sort=el('ordersSort'), drawer=el('ordersFilterDrawer');
    if(sort&&drawer&&!moved){
      moved={sort:[sort.parentNode,sort.nextSibling],drawer:[drawer.parentNode,drawer.nextSibling],drawerHidden:drawer.classList.contains('hidden')};
      el('ordersSortSlot').appendChild(sort);
      el('ordersFilterSlot').appendChild(drawer);
      drawer.classList.remove('hidden');
      sort.setAttribute('aria-labelledby','ordersSortSlotLabel');
    }
    openSheet('ordersFilterSheet');
    el('ordersMobileFilters')?.setAttribute('aria-expanded','true');
  }
  function putBack(){
    if(!moved)return;
    const sort=el('ordersSort'), drawer=el('ordersFilterDrawer');
    moved.sort[0].insertBefore(sort,moved.sort[1]);
    moved.drawer[0].insertBefore(drawer,moved.drawer[1]);
    drawer.classList.toggle('hidden',moved.drawerHidden);
    sort.removeAttribute('aria-labelledby');
    moved=null;
  }
  function close(){
    const filters=el('ordersFilterSheet'), add=el('ordersAddSheet');
    const wasFilters=filters&&!filters.hidden, wasAdd=add&&!add.hidden;
    if(filters)filters.hidden=true;
    if(add)add.hidden=true;
    putBack();
    el('ordersMobileFilters')?.setAttribute('aria-expanded','false');
    syncControls();
    if(wasFilters)el('ordersMobileFilters')?.focus();
    else if(wasAdd)el('ordersMobileAdd')?.focus();
  }
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&(!el('ordersFilterSheet')?.hidden||!el('ordersAddSheet')?.hidden))close();
  });
  // Tornando a una finestra larga i campi tornano al loro posto.
  window.addEventListener('resize',()=>{if(moved&&window.matchMedia('(min-width:768px)').matches)close();});

  window.GFOrdersMobile=Object.freeze({render,search,status,openAdd,openFilters,close});
})();
