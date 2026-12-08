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
    const node=get('dashMobileShortDate');
    if(node){node.textContent=shortDate.charAt(0).toUpperCase()+shortDate.slice(1);node.dateTime=isoDay(now);}
    // «Nuovo giro» segue il nome scelto per il settore (es. «Nuova consegna»), senza il «+» davanti: l'icona c'è già.
    if(typeof gfLabelV47==='function')text('dashMobileNewRouteLabel',String(gfLabelV47('new_route')).replace(/^\+\s*/,''));
  }

  const isoDay=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  const plural=(n,one,many)=>`${n} ${n===1?one:many}`;
  const stateOf=item=>item.stato||'Disponibile';

  function syncResourceHint(){
    text('dashMobileResourceHint',canPlan?resourceHint:'Completa la configurazione per iniziare');
  }

  function loading(){
    resourceHint='Caricamento risorse…';
    syncResourceHint();
    syncHeader();
  }

  // Riquadro risorsa: disponibili su totale, riepilogo degli altri stati e un pallino per ciascuno.
  function fillResource(prefix,items,busyState,offState,offLabel,emptyLabel){
    const free=items.filter(item=>stateOf(item)==='Disponibile').length;
    const busy=items.filter(item=>stateOf(item)===busyState).length;
    const off=items.filter(item=>stateOf(item)===offState).length;
    text(prefix+'Free',String(free));
    text(prefix+'Total','/ '+items.length);
    const parts=[];
    if(busy)parts.push(`${busy} ${busyState.toLowerCase()}`);
    if(off)parts.push(`${off} ${offLabel}`);
    text(prefix+'Text',!items.length?emptyLabel:parts.join(' · ')||'tutti liberi');
    const dots=get(prefix+'Dots');
    if(dots)dots.replaceChildren(...items.slice(0,24).map(item=>{
      const dot=document.createElement('li');
      const state=stateOf(item);
      if(state===busyState)dot.dataset.state='busy';
      else if(state===offState)dot.dataset.state=offState==='Manutenzione'?'warning':'off';
      else if(state!=='Disponibile')dot.dataset.state='off';
      return dot;
    }));
  }

  function updateResources(drivers,vehicles){
    const count=(items,state)=>items.filter(item=>stateOf(item)===state).length;
    const freeDrivers=count(drivers,'Disponibile'),freeVehicles=count(vehicles,'Disponibile');
    if(!drivers.length||!vehicles.length){
      resourceHint=`Aggiungi ${!drivers.length&&!vehicles.length?'autisti e mezzi':!drivers.length?'autisti':'mezzi'} per iniziare`;
    }else if(freeDrivers===drivers.length&&freeVehicles===vehicles.length){
      resourceHint='Tutti i mezzi e gli autisti sono liberi';
    }else{
      resourceHint=`${freeDrivers} autist${freeDrivers===1?'a':'i'} e ${freeVehicles} mezz${freeVehicles===1?'o':'i'} disponibili`;
    }
    syncResourceHint();
    fillResource('dashMobileVehicles',vehicles,'In uso','Manutenzione','in manutenzione','Nessun mezzo registrato');
    fillResource('dashMobileDrivers',drivers,'In servizio','Non disponibile','assent'+(count(drivers,'Non disponibile')===1?'e':'i'),'Nessun autista registrato');
  }

  function loadError(){
    resourceHint='Disponibilità delle risorse non disponibile';
    syncResourceHint();
    text('dashMobileLiveText','Dati non disponibili: ricarica la pagina');
    ['dashMobileVehiclesText','dashMobileDriversText','dashMobileScheduledText'].forEach(id=>text(id,'Non disponibile'));
  }

  /* Giro in primo piano: il primo giro in corso, con anello delle consegne e prossima fermata.
     Senza giri in corso il riquadro porta alla stessa scelta della dashboard da computer. */
  let liveRoute=null,otherLive=0,nextStop='';

  function syncLive(){
    const tile=get('dashMobileLiveTile'),ring=get('dashMobileLiveRing');
    if(!tile)return;
    if(!liveRoute){
      text('dashMobileLiveTitle',canPlan?'Nessun giro in corso':'Prima di pianificare');
      text('dashMobileLiveText',canPlan?'Tocca per preparare un giro dagli ordini':'Completa la configurazione dell’azienda');
      if(ring)ring.hidden=true;
      return;
    }
    const total=Math.max(0,Number(liveRoute.consegne_count)||0);
    const done=Math.max(0,Number(liveRoute.completed_count)||0);
    text('dashMobileLiveTitle',liveRoute.nome||'Giro consegne');
    const crew=[liveRoute.driver_name,liveRoute.vehicle_name].filter(Boolean).join(' · ');
    const details=[nextStop||crew||'In corso'];
    if(otherLive>0)details.push(`altri ${otherLive} in corso`);
    text('dashMobileLiveText',details.join(' · '));
    if(ring){
      ring.hidden=false;
      ring.setAttribute('aria-label',`${done} consegne su ${total} completate`);
      get('dashMobileLiveRingValue')?.setAttribute('stroke-dasharray',`${total?Math.min(100,Math.round(100*done/total)):0} 100`);
      text('dashMobileLiveRingText',`${done}/${total}`);
    }
  }

  function renderHero(summary,operational){
    canPlan=operational;
    liveRoute=summary||null;
    nextStop='';
    const status=get('dashMobileRouteStatus');
    if(status)status.hidden=!!summary;
    if(summary)toggleMap(false);
    syncResourceHint();
    syncLive();
  }

  // Fermate del giro in corso, già ordinate: la prossima è la prima non ancora completata né mancata.
  function updateNextStop(rows){
    const closed=['completata','consegnata','completed','mancata','non_consegnata','missed'];
    const next=rows.find(row=>!closed.includes(String(row.delivery_status||row.status||'').toLowerCase()));
    if(!next){nextStop='Tutte le fermate fatte';syncLive();return;}
    const time=/(\d{1,2}:\d{2})/.exec(String(next.arrivo_stimato||'').split('T').pop());
    nextStop=`Prossima: ${next.cliente_nome||'fermata '+(rows.indexOf(next)+1)}${time?' alle '+time[1]:''}`;
    syncLive();
  }

  function openLive(){
    if(liveRoute&&typeof openDashboardInProgressPage==='function')openDashboardInProgressPage(liveRoute.id);
    else if(typeof dashboardEmptyRouteAction==='function')dashboardEmptyRouteAction();
  }

  /* Giri programmati: conteggio, prossima partenza e striscia dei prossimi sette giorni.
     Toccando un giorno compaiono sotto i suoi giri, con la stessa riga della dashboard da computer. */
  let scheduledRoutes=[],selectedDay='';

  function dayLabel(iso,short){
    const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso||''));
    if(!match)return '';
    const day=new Date(Number(match[1]),Number(match[2])-1,Number(match[3]));
    if(isoDay(day)===isoDay(new Date()))return short?'Oggi':'oggi';
    const label=new Intl.DateTimeFormat('it-IT',short?{weekday:'short'}:{weekday:'short',day:'numeric'}).format(day).replace('.','');
    return short?label.charAt(0).toUpperCase()+label.slice(1):label;
  }

  function updateRoutes({scheduled=[],lateToday=[],overdue=0,inProgress=0,completedDeliveries=0}={}){
    scheduledRoutes=scheduled;
    otherLive=Math.max(0,inProgress-1);
    syncLive();
    text('dashMobileDeliveriesDone',String(completedDeliveries));
    text('dashMobileScheduledCount',String(scheduled.length));
    const late=lateToday.length;
    const next=scheduled[0];
    let note=next?`prossimo: ${[dayLabel(next.data_giro,false),next.orario_partenza?'alle '+String(next.orario_partenza).slice(0,5):''].filter(Boolean).join(' ')||'data da definire'}`:'nessuno in programma';
    if(late)note=`${late} di oggi non partit${late===1?'o':'i'} in orario`;
    else if(overdue)note=`${overdue} non avviat${overdue===1?'o':'i'} da riprogrammare`;
    text('dashMobileScheduledText',note);
    const today=new Date();
    const days=Array.from({length:7},(_,i)=>isoDay(new Date(today.getFullYear(),today.getMonth(),today.getDate()+i)));
    if(!days.includes(selectedDay))selectedDay=days.find(day=>scheduled.some(route=>route.data_giro===day))||days[0];
    const strip=get('dashMobileDays');
    if(strip)strip.replaceChildren(...days.map(day=>{
      const count=scheduled.filter(route=>route.data_giro===day).length;
      const button=document.createElement('button');
      button.type='button';
      button.className='gf-day-strip__day';
      button.dataset.day=day;
      button.setAttribute('aria-pressed',String(day===selectedDay));
      button.setAttribute('aria-label',`${dayLabel(day,false)}: ${plural(count,'giro programmato','giri programmati')}`);
      const name=document.createElement('small');name.textContent=dayLabel(day,true);
      const number=document.createElement('strong');number.textContent=String(Number(day.slice(8)));
      const badge=document.createElement('span');badge.textContent=count?String(count):'';
      button.append(name,number,badge);
      button.addEventListener('click',()=>showDay(day));
      return button;
    }));
    renderDay();
  }

  function showDay(day){
    selectedDay=day;
    document.querySelectorAll('#dashMobileDays [data-day]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.day===day)));
    renderDay();
  }

  function renderDay(){
    const box=get('dashMobileDayRoutes');
    if(!box)return;
    const routes=scheduledRoutes.filter(route=>route.data_giro===selectedDay);
    if(routes.length&&typeof dashRouteItem==='function'){box.innerHTML=routes.map(route=>dashRouteItem(route,'scheduled')).join('');return;}
    const empty=document.createElement('p');
    empty.className='gf-muted';
    empty.textContent=`Nessun giro programmato per ${dayLabel(selectedDay,false)||'questo giorno'}.`;
    box.replaceChildren(empty);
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
    const time=route.orario_partenza?' · '+String(route.orario_partenza).slice(0,5):'';
    return `${date}${time} · ${stops} fermat${stops===1?'a':'e'}${Number.isFinite(km)&&km>0?' · '+new Intl.NumberFormat('it-IT',{maximumFractionDigits:2}).format(km)+' km':''}`;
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

  window.GFDashboardMobile=Object.freeze({syncHeader,loading,updateResources,loadError,renderHero,updateNextStop,openLive,updateRoutes,showDay,updateDepot,toggleMap,routeMeta,openSheet,closeSheet,syncNav});
})();
