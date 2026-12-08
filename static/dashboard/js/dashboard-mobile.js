/* Mobile presentation of the Dashboard. Data still comes from loadDashboardHome. */
(function(){
  'use strict';
  const get=id=>document.getElementById(id);
  const text=(id,value)=>{const node=get(id);if(node)node.textContent=value;};
  let resourceHint='Caricamento risorse…';
  let canPlan=true;

  function syncHeader(){
    // Saluto della home su telefono: lo stesso testo del titolo della dashboard da computer.
    if(typeof dashboardGreetingTitle==='function')text('dashMobileGreeting',dashboardGreetingTitle());
    const now=new Date();
    const shortDate=new Intl.DateTimeFormat('it-IT',{weekday:'long',day:'numeric',month:'long'}).format(now);
    const iso=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const node=get('dashMobileShortDate');
    if(node){node.textContent=shortDate.charAt(0).toUpperCase()+shortDate.slice(1);node.dateTime=iso;}
  }

  function syncResourceHint(){
    text('dashMobileResourceHint',canPlan?resourceHint:'Completa la configurazione per iniziare');
  }

  function loading(){
    resourceHint='Caricamento risorse…';
    syncResourceHint();
    syncHeader();
  }

  function updateResources(drivers,vehicles){
    const count=(items,state)=>items.filter(item=>(item.stato||'Disponibile')===state).length;
    const freeDrivers=count(drivers,'Disponibile'),freeVehicles=count(vehicles,'Disponibile');
    if(!drivers.length||!vehicles.length){
      resourceHint=`Aggiungi ${!drivers.length&&!vehicles.length?'autisti e mezzi':!drivers.length?'autisti':'mezzi'} per iniziare`;
    }else if(freeDrivers===drivers.length&&freeVehicles===vehicles.length){
      resourceHint='Tutti i mezzi e gli autisti sono liberi';
    }else{
      resourceHint=`${freeDrivers} autist${freeDrivers===1?'a':'i'} e ${freeVehicles} mezz${freeVehicles===1?'o':'i'} disponibili`;
    }
    syncResourceHint();
  }

  function loadError(){
    resourceHint='Disponibilità delle risorse non disponibile';
    syncResourceHint();
  }

  function renderHero(summary,operational){
    canPlan=operational;
    const status=get('dashMobileRouteStatus');
    if(status)status.hidden=!!summary;
    if(summary)toggleMap(false);
    syncResourceHint();
  }

  function updateDepot(deposits,location){
    const valid=item=>item.lat!=null&&item.lon!=null&&String(item.lat).trim()!==''&&String(item.lon).trim()!==''
      &&Number.isFinite(Number(item.lat))&&Number.isFinite(Number(item.lon))&&Math.abs(Number(item.lat))<=90&&Math.abs(Number(item.lon))<=180;
    const depot=deposits.find(item=>item.predefinito&&valid(item))||deposits.find(valid);
    const place=String(location.city||'').trim();
    text('dashMobileDepotLocation',depot?[depot.nome||'Deposito',place].filter(Boolean).join(' · '):place?`Sede · ${place}`:'Configura la sede aziendale');
  }

  function toggleMap(force){
    const root=get('gfRefHeroWrap'),button=get('dashMobileMapToggle');
    if(!root||!button)return;
    const expanded=root.classList.toggle('is-map-expanded',typeof force==='boolean'?force:!root.classList.contains('is-map-expanded'));
    button.setAttribute('aria-expanded',String(expanded));
    button.textContent=expanded?'Riduci':'Espandi';
    // Il ResizeObserver della mappa reale aggiorna Leaflet alla nuova altezza.
  }

  function routeMeta(route){
    const raw=String(route.data_giro||'');
    const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    let date=raw||'Data da definire';
    if(match){
      const day=new Date(Number(match[1]),Number(match[2])-1,Number(match[3]));
      if(day.getFullYear()===Number(match[1])&&day.getMonth()===Number(match[2])-1&&day.getDate()===Number(match[3])){
        date=new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'short'}).format(day);
      }
    }
    const stops=Math.max(0,Number(route.consegne_count)||0);
    const km=Number(route.totale_km);
    return `${date} · ${stops} fermat${stops===1?'a':'e'}${Number.isFinite(km)&&km>0?' · '+new Intl.NumberFormat('it-IT',{maximumFractionDigits:2}).format(km)+' km':''}`;
  }

  // Home su telefono: una sola scheda con la scelta tra giri programmati e completati oggi.
  function showRoutes(kind){
    const grid=document.querySelector('#tab-dashboard .gf-dashboard-routes');
    if(grid)grid.dataset.mobileShow=kind;
    document.querySelectorAll('#dashMobileRoutesSwitch [data-routes]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.routes===kind)));
  }

  /* Menu in basso: ogni gruppo apre un pannello con le stesse voci del menu laterale del computer.
     Le voci si leggono dal menu laterale, così permessi, piano, contatori e voci nascoste restano identici. */
  const SHEET_TITLES={attivita:'Attività',persone:'Persone',risorse:'Risorse',sistema:'Altro'};
  let sheetTrigger=null;

  function shown(node){
    if(!node||node.hidden)return false;
    if(node.classList.contains('hidden')||node.classList.contains('gf-hidden')||node.classList.contains('collaborator-denied'))return false;
    return getComputedStyle(node).display!=='none';
  }

  function make(tag,className,content){
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(content!=null)node.textContent=content;
    return node;
  }

  function sheetRow(label,iconSource,onChoose,extra){
    const row=make('button','gf-list-item');
    row.type='button';
    const icon=make('span','gf-stat-card__icon');
    icon.setAttribute('aria-hidden','true');
    const svg=iconSource?.querySelector('svg');
    if(svg){const copy=svg.cloneNode(true);copy.removeAttribute('class');icon.appendChild(copy);}
    const main=make('span','gf-list-item__main');
    main.appendChild(make('strong',null,label));
    if(extra?.text)main.appendChild(make('small',null,extra.text));
    row.append(icon,main);
    if(extra?.count){const badge=make('span','gf-badge',extra.count);badge.dataset.status='info';row.appendChild(badge);}
    const arrow=make('span','gf-muted','›');arrow.setAttribute('aria-hidden','true');row.appendChild(arrow);
    row.addEventListener('click',()=>{closeSheet(false);onChoose();});
    return row;
  }

  function groupRows(group){
    const list=make('div','gf-list');
    document.querySelectorAll(`.gf-sidebar [data-sidebar-group="${group}"] .gf-sidebar__item`).forEach(item=>{
      if(!shown(item))return;
      const count=item.querySelector('.gf-sidebar__count');
      const label=item.querySelector('span:not(.gf-sidebar__count)')?.textContent.trim()||item.textContent.trim();
      list.appendChild(sheetRow(label,item,()=>item.click(),{count:shown(count)&&count.textContent.trim()!=='0'?count.textContent.trim():''}));
    });
    return list;
  }

  function accountRows(){
    const nodes=[];
    const user=document.querySelector('.gf-header__user');
    if(user){
      const list=make('div','gf-list');
      list.appendChild(sheetRow(get('topProfileName')?.textContent.trim()||'Il tuo account',null,()=>user.click(),{text:get('topProfileRole')?.textContent.trim()||'Profilo account'}));
      const avatar=get('topProfileAvatar')?.cloneNode(true);
      if(avatar){avatar.removeAttribute('id');list.firstChild.querySelector('.gf-stat-card__icon').replaceWith(avatar);}
      nodes.push(list);
    }
    const upgrade=get('sidebarUpgrade');
    if(shown(upgrade)){
      const copy=upgrade.cloneNode(true);
      copy.removeAttribute('id');
      copy.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
      copy.querySelector('button')?.addEventListener('click',()=>{closeSheet(false);get('sidebarUpgradeButton')?.click();});
      copy.querySelector('button')?.removeAttribute('onclick');
      nodes.push(copy);
    }
    const footer=document.querySelector('.gf-sidebar .gf-sidebar__footer');
    if(footer)nodes.push(footer.cloneNode(true));
    return nodes;
  }

  function openSheet(group){
    const overlay=get('gfMobileSheet'),body=get('gfMobileSheetBody');
    if(!overlay||!body)return;
    if(!overlay.classList.contains('gf-hidden')&&overlay.dataset.group===group){closeSheet();return;}
    overlay.dataset.group=group;
    text('gfMobileSheetTitle',SHEET_TITLES[group]||'Menu');
    body.replaceChildren(groupRows(group),...(group==='sistema'?accountRows():[]));
    document.querySelectorAll('#gfMobileBottomNavV62 [data-mobile-group]').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.mobileGroup===group)));
    sheetTrigger=document.querySelector(`#gfMobileBottomNavV62 [data-mobile-group="${group}"]`);
    overlay.classList.remove('gf-hidden');
    overlay.querySelector('.gf-modal')?.focus({preventScroll:true});
  }

  function closeSheet(restoreFocus=true){
    const overlay=get('gfMobileSheet');
    if(!overlay||overlay.classList.contains('gf-hidden'))return;
    overlay.classList.add('gf-hidden');
    delete overlay.dataset.group;
    document.querySelectorAll('#gfMobileBottomNavV62 [data-mobile-group]').forEach(button=>button.setAttribute('aria-expanded','false'));
    if(restoreFocus)sheetTrigger?.focus({preventScroll:true});
    sheetTrigger=null;
  }

  // Voce evidenziata nel menu in basso: il gruppo del menu laterale che contiene la pagina aperta.
  function syncNav(){
    const nav=get('gfMobileBottomNavV62');
    if(!nav)return;
    const active=document.querySelector('.tab:not(.hidden)')?.id?.replace(/^tab-/,'')||'dashboard';
    const current=document.querySelector('.gf-sidebar .gf-sidebar__item[aria-current="page"]');
    const group=/^dashboard/.test(active)||['giro','route-preview'].includes(active)?'dashboard':(current?.closest('[data-sidebar-group]')?.dataset.sidebarGroup||'dashboard');
    nav.querySelectorAll('button').forEach(button=>button.removeAttribute('aria-current'));
    nav.querySelector(group==='dashboard'?'[data-mobile-tab="dashboard"]':`[data-mobile-group="${group}"]`)?.setAttribute('aria-current','page');
  }

  if(typeof document!=='undefined'){
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closeSheet();});
  }

  window.GFDashboardMobile=Object.freeze({syncHeader,loading,updateResources,loadError,renderHero,updateDepot,toggleMap,routeMeta,showRoutes,openSheet,closeSheet,syncNav});
})();
