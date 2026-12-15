// Sessione verificata (collegato o no): da qui il login può comparire.
function markAuthReady(){
  document.body.dataset.gfAuth = 'ready';
}

// Il gestionale sul telefono usa per ora l'interfaccia del computer (viewport fisso a 1440 px);
// accesso e registrazione invece sono pensati per il telefono e usano la sua larghezza vera.
function useAuthViewport(phone){
  const meta = document.querySelector('meta[name="viewport"]');
  if(meta) meta.setAttribute('content', phone ? 'width=device-width, initial-scale=1' : 'width=1440');
}

function showGestionaleAfterLogin(isAdmin=false){
  // Dashboard aziendale: non attivare mai il vecchio menu Admin SaaS qui.
  // Il Super Admin usa /admin/login e /admin, separati dal gestionale aziendale.
  isAdmin = false;
  const loginCard = document.getElementById('loginCard');
  const app = document.getElementById('app');
  useAuthViewport(false);
  if(loginCard) loginCard.classList.add('hidden');
  if(app) app.classList.remove('hidden');
  markAuthReady();
  document.body.classList.add('app-logged-in');
  document.body.classList.toggle('admin-mode', !!isAdmin);
  document.body.classList.toggle('user-mode', !isAdmin);
}

function showLoginScreen(){
  const loginCard = document.getElementById('loginCard');
  const app = document.getElementById('app');
  if(app) app.classList.add('hidden');
  if(loginCard) loginCard.classList.remove('hidden');
  markAuthReady();
  document.body.classList.remove('app-logged-in');
}

let deliveries = [];
let selectedCustomer = null;
let customersCache = [];
let agentsCache = [];
let depositsCache = [];
let vehiclesCache = [];
let vehicleUsageCache = null;
let driversCache = [];
let editingDeliveryIndex = null;
let lastMapsUrl = "";
let lastRouteResult = null;
// Giro salvato che si sta modificando: resta anche quando le consegne cambiano, così il ricalcolo lo aggiorna invece di crearne un altro.
let editingRouteId = null;
let draggedStopIndex = null;
let reportData = null;
let reportSort = {drivers:{key:'consegne', dir:-1}};
// La foto del profilo è il logo dell'azienda, salvato sul server (prima restava solo nel browser
// e spariva accedendo con un altro account). La vecchia copia nel browser si elimina.
let profilePhotoData = "";
try{ localStorage.removeItem("girofacile_profile_photo"); }catch(e){}
let currentSessionUser = null;


/* ------------------------------------------------------------------
   v47 - Motore Settori Aziendali
   Una sola piattaforma, etichette/funzioni adattate al settore scelto.
------------------------------------------------------------------ */
const GF_DEFAULT_LABELS_V47 = {
  customer:"Cliente", customers:"Clienti",
  driver:"Autista", drivers:"Autisti",
  vehicle:"Mezzo", vehicles:"Mezzi",
  delivery:"Consegna", deliveries:"Consegne",
  route:"Giro", routes:"Giri",
  stop:"Fermata", stops:"Fermate",
  scheduled_routes:"Giri programmati",
  active_routes:"Giri in corso",
  completed_today:"Giri completati oggi",
  route_planning:"Pianificazione giro",
  new_route:"+ Nuovo giro"
};
let gfSectorConfigV47 = {key:"altro", name:"Altro / configurazione generica", labels:{...GF_DEFAULT_LABELS_V47}, features:[], recommended_defaults:{}};
let gfSectorOptionsV47 = [];

function gfLabelsV47(){
  return {...GF_DEFAULT_LABELS_V47, ...((gfSectorConfigV47 && gfSectorConfigV47.labels) || {})};
}
function gfLabelV47(key){ return gfLabelsV47()[key] || GF_DEFAULT_LABELS_V47[key] || key; }
function gfSectorNameV47(key){
  const found = gfSectorOptionsV47.find(x => x.key === key);
  return found ? found.name : (gfSectorConfigV47?.name || "Settore generico");
}
function setSectorConfigV47(data){
  if(!data) return;
  if(data.sector_options) gfSectorOptionsV47 = data.sector_options;
  if(data.sector_config) gfSectorConfigV47 = {...gfSectorConfigV47, ...data.sector_config, labels:{...GF_DEFAULT_LABELS_V47, ...(data.sector_config.labels || {})}};
  if(data.current) gfSectorConfigV47 = {...gfSectorConfigV47, ...data.current, labels:{...GF_DEFAULT_LABELS_V47, ...(data.current.labels || {})}};
  applySectorLabelsV47();
}
function fillSectorSelectV47(selectId, selected){
  const sel = document.getElementById(selectId);
  if(!sel || !gfSectorOptionsV47.length) return;
  const current = selected || sel.value || "";
  sel.innerHTML = `<option value="">Seleziona il settore</option>` + gfSectorOptionsV47.map(opt => `<option value="${esc(opt.key)}">${esc(opt.name)}</option>`).join("");
  if(current) sel.value = current;
}
function renderSectorFeatureChipsV47(){
  const box = document.getElementById("companySectorFeatureChips");
  if(!box) return;
  const features = gfSectorConfigV47.features || [];
  box.innerHTML = features.length ? features.map(f => `<span>${esc(f)}</span>`).join("") : `<span>Configurazione generica</span>`;
}
function applySectorLabelsV47(){
  const L = gfLabelsV47();
  document.querySelectorAll("[data-gf-label]").forEach(el => {
    const key = el.getAttribute("data-gf-label");
    if(L[key]) el.textContent = L[key];
  });
  document.querySelectorAll("[data-gf-label-prefix]").forEach(el => {
    const key = el.getAttribute("data-gf-label-prefix");
    const suffix = el.getAttribute("data-gf-label-suffix") || "";
    if(L[key]) el.textContent = L[key] + suffix;
  });
  const sectorPill = document.getElementById("companySectorPillV47");
  if(sectorPill) sectorPill.textContent = gfSectorConfigV47.name || "Settore generico";
  const sectorDesc = document.getElementById("companySectorDescriptionV47");
  if(sectorDesc) sectorDesc.textContent = `GiroFacile sta usando etichette e impostazioni consigliate per: ${gfSectorConfigV47.name || "settore generico"}.`;
  renderSectorFeatureChipsV47();
}

const STARTER_LOCKED_TABS = {
  agenti: {feature:"has_agents", title:"Agenti", text:"La gestione agenti è disponibile dal piano Business."},
  report: {feature:"has_reports", title:"Report", text:"I report avanzati sono disponibili dal piano Business."},
  "chat-autisti": {feature:"has_driver_chat", title:"Chat autisti", text:"La chat diretta con gli autisti è disponibile dal piano Business."}
};

function featureLockedForTab(name){
  if(!currentSessionUser) return null;
  const cfg = STARTER_LOCKED_TABS[name];
  if(!cfg) return null;
  const limits = currentSessionUser.limits || {};
  // La visibilità premium dipende dal piano dell'azienda, non dal ruolo "Amministratore" dell'account.
  // Così un account aziendale Starter vede la sezione nel menu, ma non il contenuto operativo.
  return limits[cfg.feature] ? null : cfg;
}

// Funzione non inclusa nel piano: si apre un pop-up con i piani che la includono (variante C),
// la pagina in cui ci si trova resta quella.
const GF_PLAN_LOCK_FEATURES = {
  has_agents: {label:"Agenti commerciali e portale", name:"Agenti", what:"Assegna i clienti ai tuoi venditori: ognuno ha il suo portale con clienti, ordini e risultati."},
  has_reports: {label:"Report avanzati", name:"Report", what:"Analizza giri, consegne, chilometri e costi per periodo, mezzo e autista."},
  has_driver_chat: {label:"Chat autisti", name:"Chat autisti", what:"Scrivi agli autisti durante il giro e ricevi le risposte in tempo reale."},
  has_delivery_signature: {label:"Firma, foto e prova di consegna", name:"Firma e foto alla consegna", what:"Il cliente firma sul telefono dell’autista; foto e prova di consegna in PDF restano allegate al giro."},
  has_order_integrations: {label:"API, Shopify e WooCommerce", name:"API, Shopify e WooCommerce", what:"Gli ordini arrivano da soli dal tuo negozio o gestionale, senza importare file."},
  has_ai: {label:"Integrazione AI", name:"Integrazione AI", what:"L’assistente spiega i giri, risponde alle domande sui dati e prepara i riepiloghi."},
  has_fleet_planning: {label:"Suddivisione automatica su più mezzi", name:"Più mezzi", what:"GiroFacile divide da solo le consegne tra mezzi e autisti, rispettando carichi, turni e orari; puoi spostare le fermate prima di confermare."}
};
let gfPlanLockChoice = null;

function gfPlanName(plan){ return window.GF_PLANS?.[plan]?.name || plan.charAt(0).toUpperCase() + plan.slice(1); }

// Vantaggi di un piano rispetto a quello attuale; Pro, se c'è anche Business, si riassume da Business in su.
function gfThousands(n){ return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); }

function gfPlanLockHighlights(plan, options, current, feature){
  const P = window.GF_PLANS || {};
  const included = key => typeof GF_PLAN_PAGE_FEATURES === "undefined" ? [] :
    GF_PLAN_PAGE_FEATURES.filter(([, inc]) => P[key] && inc(P[key])).map(([label]) => label);
  const base = options.indexOf(plan) > 0 ? options[options.indexOf(plan) - 1] : current;
  const known = new Set(included(base));
  // La funzione cliccata per prima, poi le altre che il piano aggiunge.
  const wanted = GF_PLAN_LOCK_FEATURES[feature]?.label;
  const gained = included(plan).filter(label => !known.has(label)).sort((a, b) => (b === wanted) - (a === wanted));
  if(base === current) return gained.slice(0, 3);
  const p = P[plan] || {};
  return [`Tutto il piano ${gfPlanName(base)}`, ...gained.slice(0, 1),
    `${gfThousands(p.max_orders_per_month)} ordini e ${gfThousands(p.max_routes_per_month)} giri al mese`];
}

function ensurePlanLockModal(){
  let wrap = document.getElementById("planLockModal");
  if(wrap) return wrap;
  wrap = document.createElement("div");
  wrap.id = "planLockModal";
  wrap.className = "gf-overlay hidden";
  wrap.innerHTML = '<div class="gf-modal" data-size="lg" role="dialog" aria-modal="true" aria-labelledby="planLockTitle" id="planLockDialog"></div>';
  wrap.addEventListener("click", e => { if(e.target === wrap) closePlanLockModal(); });
  // Esc chiude anche quando il fuoco non è nel pop-up (per esempio dopo il clic su una scheda).
  document.addEventListener("keydown", e => { if(e.key === "Escape") closePlanLockModal(); });
  document.body.appendChild(wrap);
  return wrap;
}

function closePlanLockModal(){
  const wrap = document.getElementById("planLockModal");
  if(wrap && !wrap.classList.contains("hidden")){
    wrap.classList.add("hidden");
    wrap._returnFocus?.focus?.();
  }
}

function pickPlanLockOption(plan){
  gfPlanLockChoice = plan;
  document.querySelectorAll("#planLockDialog [data-plan-choice]").forEach(card => {
    if(card.dataset.planChoice === plan) card.setAttribute("data-variant", "info"); else card.removeAttribute("data-variant");
  });
  const go = document.getElementById("planLockGo");
  if(go) go.textContent = `Passa a ${gfPlanName(plan)}`;
}

function confirmPlanLockUpgrade(){
  const plan = gfPlanLockChoice;
  closePlanLockModal();
  if(plan) openUpgradePanelFor(plan);
}

// feature: chiave del piano (es. "has_reports"). Restituisce true se il pop-up è stato aperto.
function openPlanLockModal(feature){
  const info = GF_PLAN_LOCK_FEATURES[feature] || {name:"Questa funzione", what:""};
  const P = window.GF_PLANS || {};
  const current = (typeof _currentPlan !== "undefined" && _currentPlan) || currentSessionUser?.plan || "starter";
  const currentPrice = Number(P[current]?.price_eur || 0);
  const options = Object.keys(P).filter(key => P[key]?.[feature] === true && key !== current && Number(P[key].price_eur || 0) > currentPrice)
    .sort((a, b) => Number(P[a].price_eur) - Number(P[b].price_eur));
  const collaborator = !!window.GFCompanyAccess?.isCollaborator();
  const wrap = ensurePlanLockModal();
  const dialog = document.getElementById("planLockDialog");
  const close = '<button type="button" class="gf-icon-button" aria-label="Chiudi" onclick="closePlanLockModal()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18"/></svg></button>';
  const kicker = collaborator ? "Non disponibile per questa azienda" : `Non incluso nel piano ${gfPlanName(current)}`;
  const head = `<header class="gf-modal__header"><div><p class="gf-kicker">${esc(kicker)}</p>
      <h2 class="gf-modal__title" id="planLockTitle">${esc(info.name)}</h2></div>${close}</header>`;
  gfPlanLockChoice = options[0] || null;
  if(collaborator || !options.length){
    dialog.innerHTML = `${head}<div class="gf-modal__body gf-stack" data-gap="lg"><p>${esc(info.what)}</p>
        <p class="gf-muted">${collaborator ? "Per usarla contatta il titolare dell’azienda." : "Funzione non disponibile per questo account."}</p></div>
      <footer class="gf-modal__footer"><button type="button" class="gf-button" data-variant="primary" onclick="closePlanLockModal()">Ho capito</button></footer>`;
  }else{
    const card = plan => `<label class="gf-card gf-planning-choice gf-stack" data-gap="sm" data-plan-choice="${esc(plan)}"${plan === gfPlanLockChoice ? ' data-variant="info"' : ""}>
        <input type="radio" name="planLockPlan" class="gf-hidden" value="${esc(plan)}"${plan === gfPlanLockChoice ? " checked" : ""} onchange="pickPlanLockOption('${esc(plan)}')">
        <span class="gf-cluster" data-justify="between"><strong class="gf-subtitle">${esc(gfPlanName(plan))}</strong>${plan === options[0] && options.length > 1 ? '<span class="gf-badge" data-status="info">Consigliato</span>' : ""}</span>
        <span class="gf-muted">${esc(P[plan].price_eur)} € al mese</span>
        <ul class="gf-list">${gfPlanLockHighlights(plan, options, current, feature).map(item => `<li>✓ ${esc(item)}</li>`).join("")}</ul></label>`;
    dialog.innerHTML = `${head}<div class="gf-modal__body gf-stack" data-gap="lg"><p>${esc(info.what)}</p>
        <p class="gf-muted">${options.length > 1 ? "La trovi in questi piani:" : "La trovi nel piano:"}</p>
        <div class="gf-grid" data-cols="${options.length > 1 ? 2 : 1}">${options.map(card).join("")}</div></div>
      <footer class="gf-modal__footer"><button type="button" class="gf-button" data-variant="secondary" onclick="closePlanLockModal()">Non ora</button>
        <button type="button" class="gf-button" data-variant="primary" id="planLockGo" onclick="confirmPlanLockUpgrade()">Passa a ${esc(gfPlanName(gfPlanLockChoice))}</button></footer>`;
  }
  wrap._returnFocus = document.activeElement;
  wrap.classList.remove("hidden");
  dialog.querySelector('.gf-modal__footer .gf-button[data-variant="primary"]')?.focus();
  return true;
}

// Sezione del menu non inclusa nel piano: pop-up al posto della pagina.
function openPlanLockForTab(name){
  const locked = featureLockedForTab(name);
  return locked ? openPlanLockModal(locked.feature) : false;
}

// Le funzioni delle sezioni si fermano senza disegnare nulla se la sezione non è inclusa.
function showLockedOrProceed(name){
  return !!featureLockedForTab(name);
}

function updatePremiumNavState(){
  Object.keys(STARTER_LOCKED_TABS).forEach(name=>{
    const cfg = featureLockedForTab(name);
    document.querySelectorAll(`.gf-sidebar__item[data-tab="${name}"]`).forEach(btn=>{
      btn.classList.toggle("is-premium-locked", !!cfg);
      btn.title = cfg ? (window.GFCompanyAccess?.isCollaborator() ? `${cfg.title}: funzionalità non disponibile per questa azienda` : `${cfg.title}: disponibile dal piano Business`) : "";
    });
  });
}

function gfRouteEnergyMetric(route){
  const r = route || {};
  const electric = String(r.energy_type || "").toLowerCase() === "elettrico" || String(r.energy_unit || "").toLowerCase() === "kwh";
  if(electric){
    let qty = r.energy_quantity_electric;
    if(qty == null && r.totale_km != null && r.energy_consumption_electric != null){
      qty = Number(r.totale_km) * Number(r.energy_consumption_electric) / 100;
    }
    const value = qty == null || Number.isNaN(Number(qty)) ? "—" : gfDecimal(qty);
    return {electric:true,label:"Consumo energia",value:value+" kWh",costLabel:"Costo energia"};
  }
  const liters = r.litri_stimati;
  const value = liters == null || Number.isNaN(Number(liters)) ? "—" : gfDecimal(liters);
  return {electric:false,label:"Litri stimati",value:value+" L",costLabel:"Costo carburante"};
}
window.gfRouteEnergyMetric = gfRouteEnergyMetric;

function updateDashboardStats(){
  try{
    const stops = deliveries.length;
    const kg = deliveries.reduce((a,d)=>a+(parseFloat(d.peso_kg)||0),0);
    const colli = deliveries.reduce((a,d)=>a+(parseInt(d.colli)||0),0);
    const warnings = deliveries.filter(d=>d.ztl || d.sponda).length;
    const setText = (id,val)=>{ const el=document.getElementById(id); if(el) el.textContent=val; };
    setText("statDeliveries", stops);
    setText("statWarnings", warnings);
    setText("summaryStops", stops);
    setText("summaryKg", kg.toFixed(0)+" kg");
    setText("summaryColli", colli);
    setText("statColli", colli);

    // Con più mezzi i prezzi sono nelle card dei mezzi: nella barra non si ripetono.
    const fleet = !!globalThis.GFFleetPlanning?.active();
    const fuelGroup = document.getElementById("statFuelGroup"); if(fuelGroup) fuelGroup.hidden = fleet;
    if(fleet) return;
    const sv=vehiclesCache.find(v=>String(v.id)===String(val("routeVehicle")));
    if(!sv){
      setText("statFuel", "");
      setText("statFuelHint", "Seleziona un mezzo");
      return;
    }

    const electric=String(sv.alimentazione||"").toLowerCase()==="elettrico";
    const unit=String(sv.alimentazione||"").toLowerCase()==="metano" ? "€/kg" : (electric ? "€/kWh" : "€/L");
    const price=electric ? (document.getElementById("electricityPrice")?.value || "") : (document.getElementById("fuelPrice")?.value || "");
    setText("statFuel", price ? price+" "+unit : "");
    setText("statFuelHint", price ? "Prezzo impostato" : "Prezzo da impostare");
  }catch(e){ console.warn('GiroFacile: operazione non completata', e); }
}

async function api(path, options = {}) {
  path = window.GFCompanyAccess?.rewrite(path) || path;
  const headers = options.body instanceof FormData ? (options.headers || {}) : {"Content-Type":"application/json", ...(options.headers || {})};
  const res = await fetch(path, {...options, headers});
  if (!res.ok) {
    let msg = "Errore";
    let errorId = null;
    try {
      const j = await res.json();
      if (j && Array.isArray(j.detail)) {
        // Errori di validazione (422): mostra il motivo leggibile del primo campo.
        const first = j.detail.find(e => e && e.msg) || {};
        const ctx = first.ctx || {};
        const italian = {
          greater_than_equal: `deve essere almeno ${ctx.ge}`,
          less_than_equal: `deve essere al massimo ${ctx.le}`,
          greater_than: `deve essere maggiore di ${ctx.gt}`,
          finite_number: "deve essere un numero valido",
          missing: "campo obbligatorio",
        }[first.type];
        msg = italian || String(first.msg || "Dati non validi").replace(/^Value error, /, "");
        const field = Array.isArray(first.loc) ? first.loc[first.loc.length - 1] : "";
        if (field && !/^Value error/.test(first.msg || "") && typeof field === "string") msg = `${field}: ${msg}`;
      } else if (j && typeof j.detail === "object") {
        msg = j.detail.message || j.detail.detail || msg;
        errorId = j.detail.error_id || j.detail.system_error_id || null;
      } else {
        msg = j.detail || msg;
        errorId = j.error_id || null;
      }
    } catch(e) {}
    const err = new Error(msg);
    err.errorId = errorId;
    throw err;
  }
  return await res.json();
}
function boolVal(id){ const el=document.getElementById(id); return el ? el.value === "true" : false; }
function val(id){ const el=document.getElementById(id); return el ? el.value : ""; }
function set(id,v){ const el=document.getElementById(id); if(el) el.value = v ?? ""; }

let settingsV41 = {delivery_signature_enabled:false, agents_enabled:false};

function agentsFeatureEnabled(){
  return !!settingsV41.agents_enabled && !featureLockedForTab("agenti");
}

function applyAgentsFeature(){
  const enabled = agentsFeatureEnabled();
  document.documentElement.dataset.gfAgents = enabled ? 'on' : 'off';
  const toggle = document.getElementById('settingAgentsEnabled');
  if(toggle){
    toggle.checked = enabled;
    toggle.disabled = !!featureLockedForTab('agenti');
  }
  if(!enabled){
    agentsCache = [];
    ['cAgent','customerFilterAgent','reportAgent'].forEach(id=>set(id,''));
  }
  ['cAgent','customerFilterAgent','reportAgent'].forEach(id=>{
    const el = document.getElementById(id);
    if(el) el.disabled = !enabled;
  });
  updateReportFilterSummary();
}

async function refreshAgentsFeature(){
  applyAgentsFeature();
  await loadAgents();
  await loadCustomers();
  await loadCustomerPicker();
  const filter = document.getElementById('reportAgent');
  if(filter) filter.innerHTML = '<option value="">Tutti gli agenti</option><option value="interno">Cliente interno</option>';
  await loadNotificationsV30(false);
}


async function loadSettingsV41(){
  try{
    settingsV41 = await api('/api/settings');
    applyAgentsFeature();
    const toggle = document.getElementById('settingDeliverySignature');
    if(toggle) toggle.checked = !!settingsV41.delivery_signature_enabled && planFeatureEnabled('has_delivery_signature');
    applyPlanFeatureControls();
    updateSettingsCountsV893();
    const state = document.getElementById('settingsSaveState');
    if(state) state.textContent = settingsV41.delivery_signature_enabled ? 'Firma cliente attiva nel portale autista.' : 'Firma cliente disattivata nel portale autista.';
  }catch(e){
    const state = document.getElementById('settingsSaveState');
    if(state) state.textContent = 'Impossibile caricare le impostazioni: ' + e.message;
    document.getElementById('settingsSaveBar')?.classList.remove('hidden');
  }
}

async function saveSettingsV41(){
  const toggle = document.getElementById('settingDeliverySignature');
  const state = document.getElementById('settingsSaveState');
  if(state) state.textContent = 'Salvataggio impostazioni...';
  try{
    settingsV41 = await api('/api/settings', {method:'PUT', body:JSON.stringify({delivery_signature_enabled: planFeatureEnabled('has_delivery_signature') && !!toggle?.checked, agents_enabled: !!document.getElementById('settingAgentsEnabled')?.checked})});
    if(state) state.textContent = settingsV41.delivery_signature_enabled ? 'Firma cliente attivata nel portale autista.' : 'Firma cliente disattivata nel portale autista.';
    await refreshAgentsFeature();
    toast('Impostazioni salvate.');
  }catch(e){
    if(state) state.textContent = 'Errore salvataggio: ' + e.message;
    alert(e.message);
  }
}

window.addEventListener('unhandledrejection', event => { if(event.reason && event.reason.gfHandled) event.preventDefault(); });
async function withButtonLoading(buttonId, loadingText, fn){
  const btn = document.getElementById(buttonId);
  const oldText = btn ? btn.textContent : '';
  if(btn){
    if(btn.dataset.saving === '1') return;
    btn.dataset.saving = '1';
    btn.disabled = true;
    btn.textContent = loadingText || 'Salvataggio...';
  }
  try{
    return await fn();
  }catch(e){
    alert(e.message || 'Errore durante il salvataggio.');
    // Già spiegato all'utente: chi aspetta il risultato riceve comunque l'errore,
    // ma dai pulsanti (onclick) non diventa un «errore non gestito» in console.
    if(e && typeof e === 'object') e.gfHandled = true;
    throw e;
  }finally{
    if(btn){
      btn.disabled = false;
      btn.textContent = oldText;
      btn.dataset.saving = '0';
    }
  }
}

function esc(s){ return String(s ?? "").replace(/[&<>"']/g, m=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[m])); }
function setImagePreview(previewId, valueId, fallback){
  const url = valueId ? (val(valueId) || "") : "";
  const el = document.getElementById(previewId);
  if(!el) return;
  el.innerHTML = url ? `<img src="${url}" alt="Foto">` : esc(fallback || "");
}
function handleImageUpload(ev, targetId, previewId, fallback){
  const file = ev?.target?.files?.[0];
  if(!file) return;
  if(file.size > 2.5 * 1024 * 1024){
    alert("L'immagine è troppo grande. Usa una foto sotto 2,5 MB.");
    ev.target.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    set(targetId, reader.result || "");
    setImagePreview(previewId, targetId, fallback);
  };
  reader.readAsDataURL(file);
}
// Logo aziendale: qualsiasi immagine leggibile dal browser (anche SVG o foto dal telefono) diventa
// un PNG dritto, con la trasparenza, al massimo 512 px: identico nel gestionale e nel PDF di consegna.
const GF_LOGO_MAX_SIDE = 512;
async function gfLogoDataUrl(file){
  const url = URL.createObjectURL(file);
  try{
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || GF_LOGO_MAX_SIDE, h = img.naturalHeight || GF_LOGO_MAX_SIDE;
    // Un SVG è vettoriale: lo si porta direttamente a 512 px; le immagini vengono solo ridotte.
    const fit = GF_LOGO_MAX_SIDE / Math.max(w, h);
    const scale = file.type === "image/svg+xml" ? fit : Math.min(1, fit);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  }finally{
    URL.revokeObjectURL(url);
  }
}
async function handleLogoUpload(ev){
  const input = ev?.target, file = input?.files?.[0];
  if(!file) return;
  try{
    set("companyLogoUrl", await gfLogoDataUrl(file));
    setImagePreview("companyLogoPreview", "companyLogoUrl", "GF");
  }catch(e){
    toast("Formato non leggibile: carica il logo in PNG, JPEG, WebP o SVG.");
  }finally{
    input.value = "";
  }
}
function clearFileInput(id){ const el=document.getElementById(id); if(el) el.value=""; }

function fascia(d){
  const m = (d.scarico_mattina_da || d.scarico_mattina_a) ? `${d.scarico_mattina_da||"--"}-${d.scarico_mattina_a||"--"}` : "--";
  const p = (d.scarico_pomeriggio_da || d.scarico_pomeriggio_a) ? `${d.scarico_pomeriggio_da||"--"}-${d.scarico_pomeriggio_a||"--"}` : "--";
  return `${m} / ${p}`;
}

/* V3.7.8.1 - Autocomplete indirizzi */
const addressAutocompleteState = {};

function markAddressVerified(input, verified){
  if(!input) return;
  input.dataset.addressVerified = verified ? "true" : "false";
  const wrap = input.closest("[data-address-autocomplete]");
  const hint = wrap?.querySelector("[data-address-hint]");
  if(hint){
    if(verified){
      hint.textContent = "Indirizzo verificato";
      hint.dataset.status = "success";
    }else if((input.value || "").trim().length >= 4){
      hint.textContent = "Indirizzo non selezionato dai suggerimenti: verifica prima del calcolo.";
      hint.dataset.status = "warning";
    }else{
      hint.textContent = "";
      delete hint.dataset.status;
    }
  }
}

function setupAddressAutocomplete(inputId, options={}){
  const input = document.getElementById(inputId);
  if(!input || input.dataset.autocompleteReady === "true") return;
  input.dataset.autocompleteReady = "true";

  let wrap = input.closest("[data-address-autocomplete]");
  if(!wrap){
    wrap = document.createElement("div");
    wrap.className = "gf-dropdown";
    wrap.setAttribute("data-address-autocomplete", "");
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
  }

  const list = document.createElement("div");
  list.className = "hidden";
  list.setAttribute("data-gf-menu", "");
  wrap.appendChild(list);

  const hint = document.createElement("div");
  hint.className = "gf-field__hint";
  hint.setAttribute("data-address-hint", "");
  wrap.appendChild(hint);

  let timer = null;

  input.addEventListener("input", () => {
    markAddressVerified(input, false);
    clearTimeout(timer);
    const q = input.value.trim();
    if(q.length < 4){
      list.classList.add("hidden");
      list.innerHTML = "";
      return;
    }

    timer = setTimeout(async () => {
      try{
        list.classList.remove("hidden");
        list.innerHTML = `<div class="gf-loading" role="status">Ricerca indirizzi...</div>`;
        let extra = "";
        if(options.comuneId){
          const v = document.getElementById(options.comuneId)?.value?.trim();
          if(v) extra += `&comune=${encodeURIComponent(v)}`;
        }
        if(options.provinciaId){
          const v = document.getElementById(options.provinciaId)?.value?.trim();
          if(v) extra += `&provincia=${encodeURIComponent(v)}`;
        }
        const rows = await api(`/api/address/search?q=${encodeURIComponent(q)}${extra}`);
        if(!rows.length){
          list.innerHTML = `<p class="gf-muted">Nessun indirizzo trovato. Prova con comune, provincia o CAP.</p>`;
          return;
        }

        list.innerHTML = rows.map((r, idx) => `
          <button type="button" class="gf-list-item" data-index="${idx}">
            <span class="gf-list-item__main"><strong>${esc(r.label.split(",").slice(0,2).join(","))}</strong>
            <small>${esc(r.label)}</small></span>
          </button>
        `).join("");

        list.querySelectorAll("[data-index]").forEach(btn => {
          btn.addEventListener("click", () => {
            const r = rows[parseInt(btn.dataset.index)];
            input.value = r.label;
            markAddressVerified(input, true);
            list.classList.add("hidden");
            list.innerHTML = "";

            if(options.comuneId && r.comune){
              const comuneEl = document.getElementById(options.comuneId);
              if(comuneEl && !comuneEl.value) comuneEl.value = r.comune;
            }
            if(options.provinciaId && r.provincia){
              const provEl = document.getElementById(options.provinciaId);
              if(provEl && !provEl.value) provEl.value = r.provincia;
            }
          });
        });
      }catch(e){
        list.innerHTML = `<p class="gf-muted">Servizio indirizzi momentaneamente non disponibile.</p>`;
      }
    }, 450);
  });

  input.addEventListener("blur", () => {
    setTimeout(() => list.classList.add("hidden"), 200);
  });

  input.addEventListener("focus", () => {
    if(list.innerHTML.trim()) list.classList.remove("hidden");
  });
}

function initAddressAutocomplete(){
  // Il cliente non usa più la ricerca live Google mentre si scrive:
  // l'indirizzo viene verificato al salvataggio (saveCustomer).
  setupAddressAutocomplete("depIndirizzo");
  setupAddressAutocomplete("dIndirizzo");
}


function mapsAddressUrl(address, stop){ return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(stop ? gfNavDestination({...stop, indirizzo:address}) : (address || "")); }
async function copyText(text, msg="Copiato negli appunti"){
  try{
    await navigator.clipboard.writeText(text || "");
    toast(msg);
  }catch(e){
    prompt("Copia questo link:", text || "");
  }
}
function toast(msg){
  const old = document.querySelector("[data-gf-toast]"); if(old) old.remove();
  const div = document.createElement("div");
  div.className = "gf-toast";
  div.setAttribute("data-gf-toast", "");
  div.setAttribute("role", "status");
  div.textContent = msg;
  document.body.appendChild(div);
  setTimeout(()=>div.remove(), 2600);
}

function loadProfilePanel(){
  const accountName = localStorage.getItem("girofacile_account_name")
    || currentSessionUser?.username
    || localStorage.getItem("girofacile_profile_name")
    || "Admin";
  const companyName = localStorage.getItem("girofacile_company_name")
    || currentSessionUser?.company_name
    || accountName;
  const email = localStorage.getItem("girofacile_profile_email") || currentSessionUser?.email || "";
  const role = localStorage.getItem("girofacile_profile_role") || currentSessionUser?.role || "Amministratore";
  const photo = currentSessionUser?.company_logo_url || "";
  // Il logo è dell'azienda: un collaboratore senza permesso di modificarla non può cambiarlo.
  const access = globalThis.GFCompanyAccess;
  const canChangeLogo = !access?.isCollaborator?.() || access.can("company.update");
  document.querySelectorAll?.('label[for="profilePhoto"]').forEach(label => { label.hidden = !canChangeLogo; });
  const initials = (accountName || "Admin").trim().charAt(0).toUpperCase() || "A";
  const setText = (id,val)=>{ const el=document.getElementById(id); if(el) el.textContent=val; };
  // La testata identifica l'azienda; il modal modifica invece l'account dell'operatore.
  // Mantiene il saluto aziendale sincronizzato con l'intestazione.
  if(typeof dashboardGreetingTitle==="function" && !document.getElementById("tab-dashboard")?.classList.contains("hidden")){
    setText("workspacePageTitle", dashboardGreetingTitle());
  }
  setText("topProfileName", companyName);
  setText("topProfileRole", role);
  const topAvatar = document.getElementById("topProfileAvatar");
  if(topAvatar){
    topAvatar.innerHTML = photo ? `<img src="${photo}" alt="Profilo">` : initials;
  }
  const preview = document.getElementById("profilePreview");
  if(preview){ preview.innerHTML = photo ? `<img src="${photo}" alt="Profilo">` : initials; }
  set("profileName", accountName); set("profileEmail", email); set("profileRole", role);
  setText("profileRoleBadge", role);
  setText("profileCompanyName", companyName);
}
async function loadPlanInfo(){
  if(window.GFCompanyAccess?.isCollaborator()){GFCompanyAccess.apply();return;}
  try{
    const checkoutResult = new URLSearchParams(window.location.search).get('checkout');
    if(checkoutResult && !window.billingReturnHandled){
      window.billingReturnHandled = true;
      if(checkoutResult === 'success'){
        try { await api('/api/billing/sync', {method:'POST',body:'{}'}); toast('Stato pagamento verificato. Consulta Piani e abbonamento.'); }
        catch(e){ toast('Conferma pagamento in attesa: aggiorna lo stato nella sezione abbonamento.'); }
      } else toast('Checkout annullato: nessun piano attivato.');
      const cleanUrl = new URL(window.location.href); cleanUrl.searchParams.delete('checkout');
      window.history.replaceState({}, '', cleanUrl);
    }
    const me = await api("/api/me");
    const plan = me.plan || "starter";
    _currentPlan = plan;
    const status = me.plan_status || "trial";
    const limits = me.limits || {};
    currentSessionUser = {...(currentSessionUser || {}), ...me};
    setSectorConfigV47(me);
    updatePremiumNavState();
    applyPlanFeatureControls();
    applyUniversalFeaturesV891();
    renderSidebarUpgrade(plan);
    document.querySelectorAll('[onclick="generateReportAIv67()"]').forEach(el=>el.classList.toggle("hidden", !limits.has_ai));

    // Badge piano
    const badge = document.getElementById("planBadge");
    const planNames = {starter:"Starter",business:"Business",pro:"Pro"};
    if(badge){
      badge.textContent = planNames[plan] || plan;
      badge.dataset.status = plan === "starter" ? "neutral" : "info";
    }
    const planActiveBtn = document.getElementById("btnPlanActive");
    if(planActiveBtn){
      planActiveBtn.textContent = "Gestisci piano";
      planActiveBtn.title = `Piano attuale: ${planNames[plan] || plan}. Apri per confrontare gli altri piani.`;
      planActiveBtn.setAttribute("aria-label", `Piano attivo: ${planNames[plan] || plan}. Visualizza gli altri piani disponibili`);
    }

    // Stato piano
    const statusBox = document.getElementById("planStatusBox");
    const statusIcon = document.getElementById("planStatusIcon");
    const statusLabel = document.getElementById("planStatusLabel");
    const statusDesc = document.getElementById("planStatusDesc");

    const setPlanStatusTone = (tone, icon) => {
      if(statusBox) statusBox.dataset.status = {"is-warning":"warning","is-success":"success","is-danger":"danger"}[tone] || "info";
      if(statusIcon) statusIcon.textContent = icon;
    };
    if(status === "trial"){
      const trialEnd = me.trial_ends_at ? new Date(me.trial_ends_at) : null;
      const daysLeft = trialEnd ? Math.max(0, Math.ceil((trialEnd - new Date()) / (1000*60*60*24))) : 0;
      setPlanStatusTone(daysLeft <= 3 ? "is-warning" : "is-info", daysLeft <= 3 ? "!" : "i");
      if(statusLabel) statusLabel.textContent = `Prova · ${daysLeft} giorni`;
      if(statusDesc) statusDesc.textContent = `La tua prova scade il ${trialEnd ? trialEnd.toLocaleDateString("it-IT") : "—"}. Effettua l'upgrade per continuare senza interruzioni.`;
    } else if(status === "active"){
      setPlanStatusTone("is-success", "✓");
      if(statusLabel) statusLabel.textContent = "Attivo";
      if(statusDesc) statusDesc.textContent = "";
    } else if(status === "past_due"){
      setPlanStatusTone("is-warning", "!");
      if(statusLabel) statusLabel.textContent = "Pagamento da completare";
      if(statusDesc) statusDesc.textContent = "Aggiorna il metodo di pagamento nella sezione abbonamento.";
    } else if(status === "expired" || status === "cancelled" || status === "incomplete"){
      setPlanStatusTone("is-danger", "×");
      if(statusLabel) statusLabel.textContent = "Scaduto";
      if(statusDesc) statusDesc.textContent = "Il tuo piano è scaduto. Effettua l'upgrade per riprendere ad usare GiroFacile.";
    } else {
      setPlanStatusTone("is-info", "i");
    }

    // Utilizzo risorse
    try{
      const [planUsage, vehicleUsage, drivers, deposits] = await Promise.all([
        api("/api/billing/my-plan"),
        api("/api/vehicles/usage"),
        api("/api/drivers"),
        api("/api/deposits"),
      ]);
      renderVehicleUsage(vehicleUsage);
      renderOrderUsage(planUsage.usage);
      const usageRows = document.getElementById("planUsageRows");
      if(usageRows){
        const rows = [
          {label:"Ordini del mese", used:planUsage.usage.orders?.used || 0, max:limits.max_orders_per_month},
          {label:"Giri del mese", used:planUsage.usage.routes?.used || 0, max:limits.max_routes_per_month},
          {label:"Collaboratori", used:planUsage.usage.resources.collaborators?.used || 0, max:limits.max_collaborators},
          {label:"Clienti", used: planUsage.usage.resources.customers.used, max: limits.max_customers},
          {label:"Mezzi standard", used: vehicleUsage.standard_used, max: vehicleUsage.standard_limit},
          {label:"Bonus elettrici", used: vehicleUsage.bonus_used, max: vehicleUsage.electric_bonus},
          {label:"Autisti", used: drivers.length, max: limits.max_drivers},
          {label:"Depositi", used: deposits.length, max: limits.max_deposits},
        ];
        const fmt = v => Number(v||0).toLocaleString("it-IT",{useGrouping:"always"});
        const label = r => `${fmt(r.used)} / ${r.max != null ? fmt(r.max) : "∞"}`;
        const width = r => r.max ? Math.max(5, Math.round(Math.min(100, (r.used||0)/r.max*100)/5)*5) : 0;
        const main = ["Ordini del mese","Clienti","Mezzi standard","Autisti"];
        usageRows.innerHTML = `<ul class="gf-bar-chart">${rows.filter(r=>main.includes(r.label)).map(r=>`<li class="gf-bar-chart__row"><span class="gf-bar-chart__label">${r.label === "Mezzi standard" ? "Mezzi" : r.label}</span><span class="gf-bar-chart__track"><span class="gf-bar-chart__fill" data-gf-width="${width(r)}"></span></span><span class="gf-bar-chart__value">${label(r)}</span></li>`).join("")}</ul>
          <p class="gf-muted">${rows.filter(r=>!main.includes(r.label)).map(r=>`${r.label} ${label(r)}`).join(" · ")}</p>`;
      }
    }catch(e){ console.warn('GiroFacile: operazione non completata', e); }

  }catch(e){ console.error("loadPlanInfo:", e); }
}

function fmtEuroV63(value){
  const n = Number(value || 0);
  return n.toLocaleString("it-IT", {style:"currency", currency:"EUR"});
}
function fmtDateV63(value){
  if(!value) return "—";
  try{return new Date(value).toLocaleDateString("it-IT");}catch(e){return "—";}
}
function billingStatusLabelV63(status){
  const map = {paid:"Pagata", pending:"In attesa", overdue:"Scaduta", failed:"Fallita", refunded:"Rimborsata", cancelled:"Annullata", active:"Attivo", trial:"Prova gratuita", expired:"Scaduto"};
  return map[status] || status || "—";
}
let _billingReturnTabV876 = "plan-account";
async function openBillingPanel(){
  if(window.GFCompanyAccess?.isCollaborator()) return;
  const current = getVisibleTabV874();
  if(current !== "billing-account") _billingReturnTabV876 = current || "plan-account";
  closeProfilePanel();
  document.getElementById("billingOverlay")?.classList.add("hidden");
  showTab("billing-account"); // carica anche i dati della fatturazione
  await window.gfBillingLoad;
  window.scrollTo({top:0, behavior:"smooth"});
}
function closeBillingPanel(){
  // Compatibilità con il vecchio flusso: la fatturazione ora è una pagina dedicata.
  if(getVisibleTabV874() === "billing-account") returnFromBillingPageV876();
}
function returnFromBillingPageV876(){
  const target = _billingReturnTabV876 === "billing-account" ? "plan-account" : (_billingReturnTabV876 || "plan-account");
  showTab(target);
}
async function managePaymentMethodsV876(){
  try { const data=await api('/api/billing/portal',{method:'POST',body:'{}'}); window.location.assign(data.url); }
  catch(e){ alert(e.message); }
}
async function loadBillingOverviewV63(){
  const loading = document.getElementById("billingLoadingV63");
  const content = document.getElementById("billingContentV63");
  if(loading) loading.classList.remove("hidden");
  if(content) content.classList.add("hidden");
  try{
    const data = await api("/api/billing/overview");
    const plan = data.plan || {};
    const company = data.company || {};
    const method = data.payment_method || {};
    const billing = data.billing || {};
    const payments = data.payments || [];
    const setText=(id,v)=>{ const el=document.getElementById(id); if(el) el.textContent=v; };
    const longDate = value => value ? new Date(value).toLocaleDateString("it-IT",{day:"numeric",month:"long",year:"numeric"}) : "—";
    const price = plan.monthly_price ? `${fmtEuroV63(plan.monthly_price)} al mese` : "";
    const planLine = [plan.name ? `Piano ${plan.name}` : "", price].filter(Boolean);
    let title = "Nessun addebito programmato";
    if(plan.next_charge_at){ title = `Prossimo addebito il ${longDate(plan.next_charge_at)}`; planLine.push("rinnovo automatico"); }
    else if(plan.status === "trial"){ title = `Prova gratuita fino al ${longDate(plan.trial_ends_at)}`; planLine.push("nessun addebito automatico alla fine della prova"); }
    else if(billing.cancel_at_period_end && plan.plan_expires_at){ title = `Attivo fino al ${longDate(plan.plan_expires_at)}`; planLine.push("disdetta registrata"); }
    else if(["expired","cancelled","incomplete"].includes(plan.status)) title = "Abbonamento scaduto";
    setText("billingNextTitleV9", title);
    setText("billingNextChargeDateV63", planLine.join(" · ") || "—");
    const toCheck = ["overdue","failed","past_due","incomplete","expired"].includes(plan.status);
    const badge = document.getElementById("billingPaymentStatusV876");
    if(badge){
      badge.textContent = toCheck ? "Da verificare" : plan.status === "trial" ? "Prova gratuita" : "Pagamenti regolari";
      badge.dataset.status = toCheck ? "warning" : plan.status === "trial" ? "info" : "success";
    }
    setText("billingPaymentMethodV63", method.provider ? `Carta gestita da ${method.provider}` : "Nessuna carta collegata");
    setText("billingPaymentMethodHintV876", toCheck ? "Controlla il metodo di pagamento" : method.provider ? "Usata per i rinnovi automatici" : "Si collega al primo acquisto");
    setText("billingInvoiceEmailV9", company.billing_email || company.company_email || "Email non indicata");
    const last = payments[0];
    const lastOk = last && last.status === "paid";
    setText("billingLastPaymentV9", !last ? "Nessun pagamento registrato" : lastOk ? "Ultimo pagamento riuscito" : `Ultimo pagamento: ${billingStatusLabelV63(last.status).toLowerCase()}`);
    setText("billingLastPaymentHintV9", last ? `${fmtDateV63(last.paid_at || last.created_at)} · ${fmtEuroV63(last.amount)}` : "Comparirà qui dopo il primo addebito");
    const lastIcon = document.getElementById("billingLastPaymentIconV9");
    if(lastIcon) lastIcon.dataset.tone = !last ? "neutral" : lastOk ? "success" : (BILLING_STATUS_TONE_V63[last.status] || "warning");
    _billingCompanyV9 = company;
    renderBillingDetailsV9(company);
    editBillingDetailsV9(false);
    renderBillingInvoicesV63(data.invoices || []);
    renderBillingPaymentsV63(payments);
    setText("billingTabInvoicesV9", `Fatture (${(data.invoices || []).length})`);
    setText("billingTabPaymentsV9", `Pagamenti (${payments.length})`);
    if(loading) loading.classList.add("hidden");
    if(content) content.classList.remove("hidden");
  }catch(e){
    if(loading) loading.innerHTML = `<div class="gf-alert" data-status="danger"><div class="gf-alert__body"><strong class="gf-alert__title">Errore caricamento fatturazione</strong><p>${esc(e.message)}</p></div></div>`;
  }
}
// Dati fiscali: lettura, modifica con barra di salvataggio, controllo per la fattura elettronica.
let _billingCompanyV9 = {};
const BILLING_DETAILS_V9 = [
  ["billingCompanyNameV63","Ragione sociale",c=>c.company_name],
  ["billingCompanyEmailV63","Email per le fatture",c=>c.billing_email || c.company_email],
  ["billingCompanyVatV63","Partita IVA",c=>c.company_vat],
  ["billingCompanyFiscalCodeV63","Codice fiscale",c=>c.company_fiscal_code],
  ["billingCompanySdiV63","Codice SDI",c=>c.company_sdi],
  ["billingCompanyPecV63","PEC",c=>c.company_pec],
  ["billingCompanyLegalAddressV63","Sede legale",c=>c.company_legal_address],
  ["billingCompanyBillingAddressV63","Indirizzo di fatturazione",c=>c.company_billing_address]
];
function renderBillingDetailsV9(company){
  const view = document.getElementById("billingDetailsViewV9");
  if(view) view.innerHTML = BILLING_DETAILS_V9.map(([,label,get])=>`<div class="gf-details__item"><dt>${label}</dt><dd>${esc(get(company) || "—")}</dd></div>`).join("");
  const missing = [];
  if(!company.company_name) missing.push("ragione sociale");
  if(!company.company_vat && !company.company_fiscal_code) missing.push("partita IVA o codice fiscale");
  if(!company.company_sdi && !company.company_pec) missing.push("codice SDI o PEC");
  if(!company.company_billing_address && !company.company_legal_address) missing.push("indirizzo");
  const check = document.getElementById("billingDetailsCheckV9");
  if(check) check.innerHTML = missing.length
    ? `<div class="gf-alert" data-status="warning"><div class="gf-alert__body"><strong class="gf-alert__title">Dati incompleti per la fattura elettronica</strong><p>Mancano: ${missing.join(", ")}.</p></div></div>`
    : `<div class="gf-alert" data-status="success"><div class="gf-alert__body"><strong class="gf-alert__title">Dati completi per la fattura elettronica</strong><p>Intestazione, codice fiscale o partita IVA, recapito SDI o PEC e indirizzo sono presenti.</p></div></div>`;
}
function editBillingDetailsV9(on){
  if(!on) BILLING_DETAILS_V9.forEach(([id,,get])=>set(id, get(_billingCompanyV9) || ""));
  document.getElementById("billingDetailsViewV9")?.classList.toggle("hidden", on);
  document.getElementById("billingDetailsFormV9")?.classList.toggle("hidden", !on);
  document.getElementById("billingDetailsEditV9")?.classList.toggle("hidden", on);
  document.getElementById("billingSaveBarV9")?.classList.add("hidden");
  if(on) document.getElementById("billingCompanyNameV63")?.focus();
}
function markBillingDetailsDirtyV9(){
  const dirty = BILLING_DETAILS_V9.some(([id,,get])=>val(id) !== (get(_billingCompanyV9) || ""));
  document.getElementById("billingSaveBarV9")?.classList.toggle("hidden", !dirty);
}
const BILLING_STATUS_TONE_V63 = {paid:"success", active:"success", trial:"info", pending:"warning", overdue:"danger", failed:"danger", expired:"danger", refunded:"neutral", cancelled:"neutral"};
function billingEmptyRowV63(columns, title, text){
  return `<tr><td colspan="${columns}"><div class="gf-empty"><strong>${title}</strong><p>${text}</p></div></td></tr>`;
}
function renderBillingInvoicesV63(invoices){
  const host=document.getElementById("billingInvoicesV63");
  if(!host) return;
  if(!invoices.length){
    host.innerHTML = billingEmptyRowV63(4, "Nessuna fattura emessa", "Le fatture compariranno qui dopo il primo addebito del piano.");
    return;
  }
  host.innerHTML = invoices.map(inv => `
    <tr>
      <td data-label="Documento"><strong>${inv.is_test ? "Documento di prova" : "Fattura"} ${esc(inv.number || "—")}</strong><br><small class="gf-muted">${fmtDateV63(inv.date)}</small></td>
      <td data-label="Descrizione">Piano ${esc(inv.plan_name || "—")}<br><small class="gf-muted">${fmtDateV63(inv.period_start)} – ${fmtDateV63(inv.period_end)}</small></td>
      <td data-label="Importo"><strong>${fmtEuroV63(inv.total)}</strong> <span class="gf-badge" data-status="${BILLING_STATUS_TONE_V63[inv.status] || "neutral"}">${billingStatusLabelV63(inv.status)}</span></td>
      <td data-label="PDF"><button type="button" class="gf-button" data-variant="secondary" data-size="sm" ${inv.pdf_available ? "" : "disabled"} onclick="${inv.pdf_available ? `window.open('/api/billing/invoices/${inv.id}/download','_blank')` : "toast('PDF fattura in preparazione')"}">Scarica PDF</button></td>
    </tr>`).join("");
}
function renderBillingPaymentsV63(payments){
  const host=document.getElementById("billingPaymentsV63");
  if(!host) return;
  if(!payments.length){
    host.innerHTML = billingEmptyRowV63(4, "Nessun pagamento registrato", "I pagamenti compariranno qui dopo il primo addebito del piano.");
    return;
  }
  const outcome = {paid:"Riuscito", failed:"Non riuscito", pending:"In attesa", refunded:"Rimborsato"};
  const method = value => ({card:"Carta", sepa_debit:"Addebito SEPA"})[value] || value || "Metodo non indicato";
  host.innerHTML = payments.map(pay => `
    <tr>
      <td data-label="Data">${fmtDateV63(pay.paid_at || pay.created_at)}</td>
      <td data-label="Esito"><span class="gf-badge" data-status="${BILLING_STATUS_TONE_V63[pay.status] || "neutral"}" data-dot>${pay.is_test ? "Prova · " : ""}${outcome[pay.status] || billingStatusLabelV63(pay.status)}</span>${pay.transaction_id ? `<br><small class="gf-muted">${esc(pay.transaction_id)}</small>` : ""}</td>
      <td data-label="Metodo">${esc(method(pay.method))}</td>
      <td data-label="Importo"><strong>${fmtEuroV63(pay.amount)}</strong></td>
    </tr>`).join("");
}
async function saveBillingDetailsV63(){
  try{
    const result = await api("/api/billing/billing-details", {method:"PUT", body:JSON.stringify({
      company_name: val("billingCompanyNameV63"),
      company_email: val("billingCompanyEmailV63"),
      company_vat: val("billingCompanyVatV63"),
      company_fiscal_code: val("billingCompanyFiscalCodeV63"),
      company_pec: val("billingCompanyPecV63"),
      company_sdi: val("billingCompanySdiV63"),
      company_legal_address: val("billingCompanyLegalAddressV63"),
      company_billing_address: val("billingCompanyBillingAddressV63"),
    })});
    toast("Dati fatturazione salvati");
    if(result?.company){ _billingCompanyV9 = result.company; renderBillingDetailsV9(result.company); editBillingDetailsV9(false); }
    loadCompanyProfile?.();
  }catch(e){ alert(e.message); }
}



let _selectedUpgradePlan = null;
let _currentPlan = null;

const PLAN_FEATURES = Object.fromEntries(Object.keys(window.GF_PLANS || {}).map(p=>[p,planFeatures(p)]));

let _planReturnTabV874 = "dashboard";
function getVisibleTabV874(){
  const el = Array.from(document.querySelectorAll(".tab")).find(x=>!x.classList.contains("hidden"));
  return el?.id?.replace(/^tab-/, "") || "dashboard";
}
function syncPlanPageHeaderV874(){
  const names = {starter:"Starter",business:"Business",pro:"Pro"};
  const name = names[_currentPlan] || (_currentPlan || "—");
  const me = typeof currentSessionUser === "undefined" ? null : currentSessionUser;
  const badge = document.getElementById("planPageBadgeV874");
  const title = document.getElementById("planPageCurrentNameV874");
  const status = document.getElementById("planPageCurrentStatusV874");
  const state = {trial:["In prova","info"],active:["Attivo","success"],past_due:["Pagamento da completare","warning"],
    expired:["Scaduto","danger"],cancelled:["Scaduto","danger"],incomplete:["Scaduto","danger"]}[me?.plan_status] || ["—","neutral"];
  if(title) title.textContent = name;
  if(badge){ badge.textContent=state[0]; badge.dataset.status=state[1]; }
  if(status){
    const price = window.GF_PLANS?.[_currentPlan]?.price_eur;
    const parts = price != null ? [`${fmtEuroV63(price)}/mese`] : [];
    const date = value => value ? new Date(value).toLocaleDateString("it-IT",{day:"numeric",month:"long",year:"numeric"}) : "";
    if(me?.plan_status === "trial" && me.trial_ends_at) parts.push(`prova gratuita fino al ${date(me.trial_ends_at)}`);
    else if(me?.plan_expires_at) parts.push(`${me.cancel_at_period_end?"attivo fino al":"rinnovo il"} ${date(me.plan_expires_at)}`);
    // Cambio al piano inferiore già programmato: si legge qui, non in un riquadro separato.
    const pending = window._pendingPlanV874;
    if(pending && pending !== _currentPlan) parts.push(`poi passa a ${names[pending] || pending}`);
    status.textContent = parts.join(" · ") || "Gestisci il tuo abbonamento e confrontalo con gli altri piani disponibili.";
  }
}
function openPlanAccountPage(plan){
  if(window.GFCompanyAccess?.isCollaborator()) return;
  const current = getVisibleTabV874();
  if(current !== "plan-account") _planReturnTabV874 = current;
  closeProfilePanel();
  closeBillingPanel();
  if(!_currentPlan && typeof currentSessionUser !== "undefined" && currentSessionUser?.plan) _currentPlan = currentSessionUser.plan;
  _selectedUpgradePlan = plan || _currentPlan || "starter";
  showTab("plan-account");
  renderUpgradeCards();
  syncPlanPageHeaderV874();
  window.scrollTo({top:0, behavior:"smooth"});
}
function returnFromPlanAccount(){
  showTab(_planReturnTabV874 || "dashboard");
  setTimeout(()=>openProfilePanel(), 40);
}
function openUpgradePanel(){ openPlanAccountPage(); }
function openUpgradePanelFor(plan){ if(window.GFCompanyAccess?.isCollaborator()) return; openPlanAccountPage(plan || "business"); }
function closeUpgradePanel(){ returnFromPlanAccount(); }
// Icone dei piani (tratto come il menu): furgone, percorso, razzo.
const PLAN_ICONS_V9 = {
  starter:'<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  business:'<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  pro:'<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-.68 1-2c.56-1.65 2-1 2-1"/><path d="M12 15v5s.68-.55 2-1c1.65-.56 1-2 1-2"/>'
};
function renderUpgradeCards(){
  if(window.GFCompanyAccess?.isCollaborator()) return;
  const plans = ["starter","business","pro"];
  const descriptions = {
    starter:"Per chi parte con pochi mezzi.",
    business:"Per aziende con più mezzi e consegne ogni giorno.",
    pro:"Per flotte grandi e più depositi, con l'AI."
  };
  const item = ([included,label]) => included
    ? `<span><span class="gf-badge" data-status="success" role="img" aria-label="Incluso">✓</span> ${esc(label)}</span>`
    : `<span class="gf-muted"><span class="gf-badge" data-status="neutral" role="img" aria-label="Non incluso">✕</span> ${esc(label)}</span>`;
  document.getElementById("upgradePlanCards").innerHTML = plans.map(p => {
    const f = PLAN_FEATURES[p];
    const isCurrent = p === _currentPlan;
    const isSelected = p === _selectedUpgradePlan;
    const bonus = Number(window.GF_PLANS[p].electric_vehicle_bonus || 0);
    const q = window.GF_PLANS[p], n = value => Number(value).toLocaleString("it-IT",{useGrouping:"always"});
    const limits = [`${n(q.max_orders_per_month)} ordini/mese`, `${n(q.max_routes_per_month)} giri/mese`, `${n(q.max_customers)} clienti`,
      `${n(q.max_deposits)} ${Number(q.max_deposits)===1?"deposito":"depositi"}`, `${n(q.max_vehicles)} mezzi · ${n(q.max_drivers)} autisti`,
      `${n(q.max_collaborators)} collaboratori aziendali`, ...(bonus ? [`+${bonus} ${bonus===1?"veicolo elettrico":"veicoli elettrici"} bonus`] : [])];
    const badge = isCurrent ? '<span class="gf-badge" data-status="success">Piano attuale</span>'
      : p === "business" ? '<span class="gf-badge" data-status="info">Consigliato</span>'
      : p === "pro" ? '<span class="gf-badge" data-status="info">Più capacità</span>' : "";
    return `<label class="gf-card gf-stack gf-planning-choice" data-plan-card="${p}"${isSelected?' data-variant="info"':''}>
      <span class="gf-cluster" data-justify="between"><span class="gf-stat-card__icon"${isSelected?'':' data-tone="neutral"'}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PLAN_ICONS_V9[p]}</svg></span><span class="gf-cluster">${badge}<input type="radio" name="upgradePlan" value="${p}" aria-label="${f.name}"${isSelected?' checked':''} onchange="selectUpgradePlan('${p}')"></span></span>
      <strong class="gf-planning-choice__title">${f.name}</strong>
      <span class="gf-muted">${descriptions[p]}</span>
      <p><strong class="gf-stat-card__value">${f.price}</strong> <span class="gf-muted">${f.period}</span></p>
      <div class="gf-stack" data-gap="sm"><p class="gf-kicker">Limiti</p>${limits.map(label=>item([true,label])).join("")}</div>
      <div class="gf-stack" data-gap="sm"><p class="gf-kicker">Funzioni</p>${planPageFeatures(p).map(item).join("")}</div>
    </label>`;
  }).join("");
  api("/api/billing/my-plan").then(renderSubscriptionControls).catch(e=>toast(e.message));
  renderPlanChangeBar();
  renderPlanComparisonV875();
}
function selectUpgradePlan(plan){
  _selectedUpgradePlan = plan;
  renderUpgradeCards();
}
// Barra flottante del cambio piano: compare solo con un piano diverso da quello attuale.
function renderPlanChangeBar(){
  const bar = document.getElementById("planChangeBar");
  if(!bar) return;
  const plan = window.GF_PLANS?.[_selectedUpgradePlan], current = window.GF_PLANS?.[_currentPlan];
  // Piano scaduto, disdetto o da pagare: si può rinnovare anche lo stesso piano.
  const renewal = _selectedUpgradePlan === _currentPlan && planNeedsRenewal();
  bar.hidden = !plan || (_selectedUpgradePlan === _currentPlan && !renewal);
  if(bar.hidden) return;
  const when = renewal ? "rinnovo dello stesso piano" : current && plan.price_eur < current.price_eur ? "dal prossimo rinnovo" : "conguaglio calcolato alla conferma";
  document.getElementById("planChangeSummary").textContent = `${renewal?"Rinnova ":""}${plan.name} · ${fmtEuroV63(plan.price_eur)}/mese · ${when}`;
}
function planNeedsRenewal(){
  const status = typeof currentSessionUser === "undefined" ? null : currentSessionUser?.plan_status;
  return ["expired","cancelled","incomplete","past_due"].includes(status);
}

function renderPlanComparisonV875(){
  const box = document.getElementById("planComparisonV875");
  if(!box) return;
  const plans = ["starter","business","pro"];
  const limits = planComparisonRows().filter(([,key])=>!key.startsWith("has_")).map(([label,key])=>[label,...plans.map(p=>esc(Number(window.GF_PLANS[p][key]).toLocaleString("it-IT",{useGrouping:"always"})))]);
  const features = GF_PLAN_PAGE_FEATURES.map(([label])=>[label,...plans.map(p=>planPageFeatures(p).find(([,name])=>name===label)[0]
    ? '<span class="gf-badge" data-status="success">Incluso</span>' : '<span class="gf-muted">Non incluso</span>')]);
  const open = box.open;
  box.innerHTML = `<summary class="gf-panel__header"><div><h2 class="gf-panel__title">Confronto completo delle funzioni</h2><p class="gf-muted">Tutti i limiti e le funzioni dei tre piani in una tabella.</p></div></summary>
  <div class="gf-table-wrap"><table class="gf-table" data-gf-responsive="cards"><thead><tr><th scope="col">Funzione</th><th scope="col">Starter</th><th scope="col">Business</th><th scope="col">Pro</th></tr></thead><tbody>${[...limits,...features].map(r=>`<tr><td data-label="Funzione">${r[0]}</td><td data-label="Starter">${r[1]}</td><td data-label="Business">${r[2]}</td><td data-label="Pro">${r[3]}</td></tr>`).join("")}</tbody></table></div>`;
  box.open = open;
}
async function confirmUpgrade(){ return checkoutOrChangePlan(); }

async function loadAccountProfileV81(){
  try{
    const data = await api("/api/account-profile");
    set("profileName", data.username || "");
    set("profileEmail", data.email || "");
    set("profileRole", data.role || "Amministratore");
    localStorage.setItem("girofacile_account_name", data.username || "Admin");
    localStorage.setItem("girofacile_profile_email", data.email || "");
    localStorage.setItem("girofacile_profile_role", data.role || "Amministratore");
    currentSessionUser = {...(currentSessionUser || {}), username:data.username || "Admin", email:data.email || "", role:data.role || currentSessionUser?.role};
    loadProfilePanel();
    return data;
  }catch(e){
    console.warn("loadAccountProfileV81", e);
    loadProfilePanel();
    return null;
  }
}

function toggleProfilePasswordPanel(show){
  const panel=document.getElementById("profilePasswordChangePanel");
  if(!panel) return;
  const visible=typeof show==="boolean" ? show : panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !visible);
  const trigger=document.getElementById("profileSecurityOpenBtn");
  if(trigger) trigger.setAttribute("aria-expanded", visible ? "true" : "false");
  if(!visible){
    ["profileCurrentPassword","profileNewPassword","profileConfirmPassword"].forEach(id=>set(id,""));
    passwordStrengthControllers.profile?.refresh();
  }else{
    setTimeout(()=>document.getElementById("profileCurrentPassword")?.focus(), 50);
  }
}

// Profilo: come in Profilo azienda, la barra "Salva modifiche" compare solo dopo una modifica.
let profileBaselineV9 = null;
function profileSnapshotV9(){ return JSON.stringify([val("profileName"), val("profileEmail"), !!profilePhotoData]); }
function updateProfileSaveBar(){
  const dirty = profileBaselineV9 !== null && profileSnapshotV9() !== profileBaselineV9;
  document.getElementById("profileSaveBar")?.classList.toggle("hidden", !dirty);
}
function resetProfileChanges(){
  profilePhotoData = null;
  const photo = document.getElementById("profilePhoto"); if(photo) photo.value = "";
  loadProfilePanel();
  profileBaselineV9 = profileSnapshotV9();
  updateProfileSaveBar();
}
async function openProfilePanel(){
  document.getElementById("logoutBtn")?.classList.remove("hidden");
  profilePhotoData = null;
  await loadAccountProfileV81();
  profileBaselineV9 = profileSnapshotV9();
  updateProfileSaveBar();
  loadPlanInfo();
  toggleProfilePasswordPanel(false);
  const el=document.getElementById("profileOverlay"); if(el) el.classList.remove("hidden");
}
function closeProfilePanel(ev){
  const el=document.getElementById("profileOverlay"); if(el) el.classList.add("hidden");
  // Chiudere senza salvare annulla le modifiche, come "Annulla" nella barra.
  if(profileBaselineV9 !== null && profileSnapshotV9() !== profileBaselineV9) resetProfileChanges();
  toggleProfilePasswordPanel(false);
}
async function previewProfilePhoto(event){
  const input = event.target, file = input.files && input.files[0];
  if(!file) return;
  try{
    profilePhotoData = await gfLogoDataUrl(file);
    const preview = document.getElementById("profilePreview");
    if(preview) preview.innerHTML = `<img src="${profilePhotoData}" alt="Profilo">`;
    updateProfileSaveBar();
  }catch(e){
    toast("Formato non leggibile: carica l'immagine in PNG, JPEG, WebP o SVG.");
  }finally{
    input.value = "";
  }
}
async function saveProfilePanel(){
  try{
    const payload = {
      username: val("profileName") || "Admin",
      email: val("profileEmail")
    };
    const res = await api("/api/account-profile", {method:"PUT", body:JSON.stringify(payload)});
    const account = res.account || payload;
    localStorage.setItem("girofacile_account_name", account.username || "Admin");
    localStorage.setItem("girofacile_profile_email", account.email || "");
    localStorage.setItem("girofacile_profile_role", account.role || "Amministratore");
    currentSessionUser = {...(currentSessionUser || {}), username:account.username, email:account.email};
    if(profilePhotoData){
      // La nuova foto diventa il logo dell'azienda, salvato sul server per tutti gli accessi.
      const saved = await api("/api/company-profile", {method:"PUT", body:JSON.stringify({company_logo_url: profilePhotoData})});
      currentSessionUser.company_logo_url = saved?.company?.company_logo_url || currentSessionUser.company_logo_url;
      if(document.getElementById("companyLogoUrl")){ set("companyLogoUrl", currentSessionUser.company_logo_url || ""); setCompanyLogoPreview(); }
    }
    profilePhotoData = null;
    loadProfilePanel();
    profileBaselineV9 = profileSnapshotV9();
    updateProfileSaveBar();
    toast("Profilo account aggiornato nel database");
  }catch(e){
    alert(e.message || "Errore salvataggio profilo account");
  }
}

async function changeProfilePassword(){
  const currentPassword=val("profileCurrentPassword");
  const newPassword=val("profileNewPassword");
  const confirmPassword=val("profileConfirmPassword");
  if(!currentPassword){ alert("Inserisci la password attuale."); return; }
  const passwordCheck=passwordSecurityAssessment(newPassword,passwordContextForProfile());
  if(!passwordCheck.acceptable){ alert(passwordCheck.message); return; }
  if(newPassword !== confirmPassword){ alert("La conferma non coincide con la nuova password."); return; }

  return withButtonLoading("profileChangePasswordBtn", "Aggiornamento...", async()=>{
    await api("/api/account-password/change", {
      method:"POST",
      body:JSON.stringify({
        current_password:currentPassword,
        new_password:newPassword,
        confirm_password:confirmPassword
      })
    });
    ["profileCurrentPassword","profileNewPassword","profileConfirmPassword"].forEach(id=>set(id,""));
    toast("Password aggiornata. Accedi di nuovo con la nuova password.");
    setTimeout(()=>{ window.location.href="/login"; }, 900);
  });
}

async function requestProfilePasswordReset(){
  return withButtonLoading("profilePasswordResetEmailBtn", "Invio link...", async()=>{
    const account=await api("/api/account-profile");
    const email=(account?.email || "").trim();
    if(!email){
      alert("Prima associa un indirizzo email all'account e salvalo.");
      return;
    }
    await api("/api/password-reset/request", {method:"POST", body:JSON.stringify({email})});
    toast("Link di reimpostazione inviato all'email dell'account.");
  });
}
function printStopsTable(){
  if(!lastRouteResult){ alert("Nessun risultato giro da stampare"); return; }
  const r = lastRouteResult;
  const consegne = r.consegne || [];
  const depotLine = (title, arrival, departure) => `<tr><td></td><td><strong>${title}</strong></td><td></td><td>${esc(arrival || "")}</td><td>${esc(departure || "")}</td><td></td><td></td><td></td></tr>`;
  const rows = (consegne.length ? depotLine("Partenza dal deposito", "", r.orario_partenza || "-") : "") + GFDriverBreaks.table(r,0,8)+consegne.map((d,i) => `
    <tr>
      <td>${esc(d.ordine)}</td>
      <td>${esc(d.cliente_nome)}${globalThis.GFOrderPlanning?.describe(d)||""}</td>
      <td>${esc(d.indirizzo)}</td>
      <td>${esc(d.arrivo_stimato || "-")}</td>
      <td>${esc(d.partenza_stimata || "-")}</td>
      <td>${Math.round(parseFloat(d.attesa_min)||0)} min</td>
      <td>${d.km_tappa == null ? "-" : gfDecimal(d.km_tappa)}</td>
      <td>${esc(d.warning || "OK")}</td>
    </tr>`+GFDriverBreaks.table(r,i+1,8)).join("") + (consegne.length && r.rientro_deposito ? depotLine("Rientro al deposito", r.orario_rientro_stimato || "-", "") : "");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Stampa dettaglio fermate - GiroFacile</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;margin:28px;color:#111827;font-size:13px;}
    h1{font-size:24px;margin:0 0 6px;} .meta{margin:0 0 16px;line-height:1.7;color:#374151;}
    table{width:100%;border-collapse:collapse;} th,td{border:1px solid #d1d5db;padding:8px;text-align:left;vertical-align:top;}
    th{background:#f3f4f6;font-size:12px;} td{font-size:12px;} .footer{margin-top:18px;color:#6b7280;font-size:11px;}
    @page{size:auto;margin:12mm;}
  </style></head><body>
    <h1>GiroFacile - Dettaglio fermate</h1>
    <div class="meta">
      <strong>Giro:</strong> ${esc(r.nome || val("routeName") || "Giro consegne")}<br>
      <strong>Data:</strong> ${esc(r.data_giro || val("routeDate") || "-")} · <strong>Partenza:</strong> ${esc(r.orario_partenza || "-")} · <strong>Rientro stimato:</strong> ${esc(r.orario_rientro_stimato || "-")}<br>
      <strong>Km totali:</strong> ${gfKm(r.totale_km)} · <strong>Tempo totale:</strong> ${Math.round(r.totale_minuti || 0)} min · <strong>Costo carburante:</strong> € ${r.costo_carburante == null ? "-" : gfDecimal(r.costo_carburante)}
    </div>
    <table><thead><tr><th>Ordine</th><th>Cliente</th><th>Indirizzo</th><th>Arrivo</th><th>Ripartenza</th><th>Attesa</th><th>Km tappa</th><th>Avvisi</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="footer">Stampa generata da GiroFacile</div>
  </body></html>`;
  const w = window.open("", "_blank");
  if(!w){ alert("Consenti i popup per stampare il dettaglio fermate"); return; }
  w.document.open(); w.document.write(html); w.document.close();
  setTimeout(()=>{ w.focus(); w.print(); }, 300);
}

async function checkLogin(){
  return (async () => {
    const me = await api("/api/me");
    if(me.authenticated && me.role && me.role !== "admin"){
      window.location.href = me.redirect_url || (me.role === "driver" ? "/driver" : "/agent");
      return;
    }
    if(!me.authenticated){
      useAuthViewport(true);
      markAuthReady();
      // Dalla pagina iniziale (pulsante Registrati, «Prova gratis» di un piano o email scritta)
      // si apre subito la registrazione: piano ed email li inserisce updateSignupPlanFeatures.
      const params = new URLSearchParams(window.location.search);
      if(params.has('registrati') || params.get('plan') || params.get('email')) toggleSignup(true);
    }
    if(me.authenticated){
      // Foto, nome ed email salvati nel browser sono dell'ultimo account collegato: con un altro account si scartano.
      const previousAccount = localStorage.getItem("girofacile_account_name");
      if(previousAccount && me.username && previousAccount !== me.username){
        ["girofacile_profile_photo","girofacile_profile_name","girofacile_profile_role","girofacile_company_name","girofacile_profile_email"].forEach(key=>localStorage.removeItem(key));
        profilePhotoData = "";
      }
      currentSessionUser = me;
      // Piano attivo noto subito: Piani e abbonamento può aprirsi anche dal riquadro della sidebar,
      // prima che il pannello del profilo abbia caricato le informazioni del piano.
      _currentPlan = me.plan || "starter";
      setSectorConfigV47(me);
      showGestionaleAfterLogin(false);
      updatePremiumNavState();
      renderSidebarUpgrade(me.plan || "starter");
      window.GFSidebarFit?.();
      // Giri in bozza: la voce nella sidebar compare subito se ce ne sono.
      window.GFPlanningDrafts?.load();
      document.getElementById("logoutBtn").classList.remove("hidden");
      document.getElementById("notificationBellBtn")?.classList.remove("hidden");
      if(me.username) localStorage.setItem("girofacile_account_name", me.username);
      if(me.company_name || me.username) localStorage.setItem("girofacile_company_name", me.company_name || me.username);
      if(me.email) localStorage.setItem("girofacile_profile_email", me.email);
      await initApp();
    }
  })();
}
function toggleSignup(show){
  const loginPanel = document.getElementById("loginPanel");
  const signupPanel = document.getElementById("signupPanel");
  const forgotBox = document.getElementById("forgotBox");
  if(loginPanel) loginPanel.classList.toggle("hidden", !!show);
  if(signupPanel) signupPanel.classList.toggle("hidden", !show);
  if(show){
    updateSignupPlanFeatures();
    setupSignupAddressAutocomplete();
    // Finestra dei cookie prima dell'iscrizione, se non c'è ancora una scelta (vedi marketing-consent.js).
    window.GFMarketing?.askBeforeSignup?.();
  }
  // Quando apro la registrazione nascondo il recupero password.
  // Quando torno al login, invece, non lo richiudo automaticamente: altrimenti
  // il click su “Password dimenticata?” apre e richiude subito il box.
  if(show && forgotBox) forgotBox.classList.add("hidden");
}
function toggleForgotPassword(show){
  const loginPanel = document.getElementById("loginPanel");
  const signupPanel = document.getElementById("signupPanel");
  const resetPanel = document.getElementById("resetPasswordPanel");
  const box = document.getElementById("forgotBox");
  if(signupPanel) signupPanel.classList.add("hidden");
  if(resetPanel) resetPanel.classList.add("hidden");
  if(loginPanel) loginPanel.classList.remove("hidden");
  if(box) box.classList.toggle("hidden", !show);
  if(show){
    setTimeout(() => document.getElementById("forgotEmail")?.focus(), 50);
  }
}

// Fix v25: gestione robusta click recupero password anche se l'onclick inline viene coperto/non agganciato
document.addEventListener("click", function(e){
  const forgotBtn = e.target.closest && e.target.closest("#forgotPasswordBtn");
  if(forgotBtn){
    e.preventDefault();
    e.stopPropagation();
    toggleForgotPassword(true);
    return;
  }
  const cancelBtn = e.target.closest && e.target.closest("#forgotPasswordCancelBtn");
  if(cancelBtn){
    e.preventDefault();
    e.stopPropagation();
    toggleForgotPassword(false);
    return;
  }
});

// Fix v26: espone le funzioni anche per onclick inline dopo login unico
window.toggleForgotPassword = toggleForgotPassword;
window.requestPasswordReset = requestPasswordReset;
window.login = login;
window.signup = signup;
window.confirmPasswordReset = confirmPasswordReset;

function bindLoginRecoveryActions(){
  const forgotBtn = document.getElementById("forgotPasswordBtn");
  const cancelBtn = document.getElementById("forgotPasswordCancelBtn");
  const forgotSubmit = document.getElementById("forgotPasswordSubmitBtn") || document.querySelector("#forgotBox button");
  if(forgotBtn) forgotBtn.onclick = (e) => { e.preventDefault(); toggleForgotPassword(true); };
  if(cancelBtn) cancelBtn.onclick = (e) => { e.preventDefault(); toggleForgotPassword(false); };
  if(forgotSubmit) forgotSubmit.onclick = (e) => { e.preventDefault(); requestPasswordReset(); };
}

let passwordResetContext = [];
let passwordStrengthControllers = {};

function passwordContextForSignup(){
  return [val("signupCompany"), val("signupUser"), val("signupEmail")];
}
function passwordContextForProfile(){
  return [
    val("profileName"),
    val("profileEmail"),
    currentSessionUser?.company_name || localStorage.getItem("girofacile_company_name") || ""
  ];
}
function passwordSecurityAssessment(password, context){
  const service=window.GiroFacilePasswordStrength;
  if(service) return service.assess(password, context || []);
  const fallbackOk=password.length>=8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /[^A-Za-z0-9\s]/.test(password);
  return {acceptable:fallbackOk,message:"La password deve avere almeno 8 caratteri, una maiuscola, una minuscola e un carattere speciale"};
}
function initPasswordStrengthUi(){
  const service=window.GiroFacilePasswordStrength;
  if(!service) return;
  passwordStrengthControllers.signup=service.attach({
    inputId:"signupPass",meterId:"signupPasswordMeter",context:passwordContextForSignup,revealOnFocus:true,
    watchIds:["signupCompany","signupUser","signupEmail"]
  });
  passwordStrengthControllers.reset=service.attach({
    inputId:"resetPassword1",meterId:"resetPasswordMeter",confirmInputId:"resetPassword2",
    buttonId:"resetPasswordSubmitBtn",context:()=>passwordResetContext
  });
  passwordStrengthControllers.profile=service.attach({
    inputId:"profileNewPassword",meterId:"profilePasswordMeter",confirmInputId:"profileConfirmPassword",
    buttonId:"profileChangePasswordBtn",context:passwordContextForProfile,
    watchIds:["profileName","profileEmail"]
  });
}
if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",initPasswordStrengthUi,{once:true});
else initPasswordStrengthUi();


function getSelectedPlan(){
  const select = document.getElementById("signupPlanSelect");
  if(select && select.value) return select.value;
  return "business";
}
function updateSignupPlanFeatures(){
  const select=document.getElementById('signupPlanSelect');
  if(select && !select.dataset.planInitialized){
    const params=new URLSearchParams(window.location.search);
    const requested=params.get('plan');
    if(Object.hasOwn(window.GF_PLANS || {},requested))select.value=requested;
    // Email scritta nella landing (/login?email=...): precompila la registrazione.
    const email=document.getElementById('signupEmail');
    if(email && !email.value && params.get('email'))email.value=params.get('email').trim().slice(0,254);
    select.dataset.planInitialized='true';
  }
  const plan=window.GF_PLANS[getSelectedPlan()] || {};
  const summary=document.getElementById('signupPlanSummary');
  const days=Number(plan.trial_days ?? window.GF_TRIAL_DAYS ?? 14);
  if(summary)summary.textContent=`Piano ${plan.name || ''}${days>0?` · ${days} giorni di prova gratuita`:''} · Nessuna carta richiesta`;
}
// Errore della registrazione sotto il campo (stile del gestionale), non in un avviso del browser.
function signupInvalid(id, message){
  const control = document.getElementById(id);
  if(!control){ alert(message); return false; }
  control.setCustomValidity(message);
  control.reportValidity();
  control.addEventListener("input", () => control.setCustomValidity(""), {once:true});
  return false;
}
// Sede operativa in una riga: suggerimenti Google Places mentre si scrive (/api/signup/address-*).
// Città, CAP e paese arrivano dall'indirizzo scelto. Se il servizio non risponde, o non trova niente
// per il testo scritto (04/12/2026), si accetta l'indirizzo scritto a mano.
let signupAddressChoice = null;
let signupAddressServiceDown = false;
let signupAddressNoMatch = false;
function signupAddressSession(){
  const raw = window.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
  return raw.replace(/[^A-Za-z0-9]/g, "").slice(0, 36);
}
function setupSignupAddressAutocomplete(){
  const input = document.getElementById("signupAddress");
  if(!input || input.dataset.autocompleteReady === "true") return;
  input.dataset.autocompleteReady = "true";
  const wrap = document.createElement("div");
  wrap.className = "gf-dropdown";
  wrap.setAttribute("data-address-autocomplete", "");
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const list = document.createElement("div");
  list.className = "hidden";
  list.setAttribute("data-gf-menu", "");
  list.setAttribute("role", "listbox");
  wrap.appendChild(list);
  const hint = document.createElement("div");
  hint.className = "gf-field__hint";
  hint.id = "signupAddressHint";
  hint.setAttribute("data-address-hint", "");
  wrap.appendChild(hint);
  // asked: ultima ricerca di suggerimenti; picked: ultima scelta. Una risposta arrivata dopo una modifica
  // del campo viene ignorata, così non può rimettere un indirizzo vecchio (04/12/2026).
  let session = signupAddressSession(), timer = null, asked = 0, picked = 0;
  const say = (text, status) => { hint.textContent = text; if(status) hint.dataset.status = status; else delete hint.dataset.status; };
  const close = () => { list.classList.add("hidden"); list.innerHTML = ""; };
  const unavailable = () => { signupAddressServiceDown = true; close(); say("Suggerimenti non disponibili: scrivi via, numero civico, CAP e città.", "warning"); };
  say("Inizia a scrivere e scegli l'indirizzo dai suggerimenti.");
  async function choose(row){
    const mine = ++picked;
    close();
    input.value = row.label;
    signupAddressNoMatch = false;
    say("Verifica dell'indirizzo...");
    try{
      const place = await api(`/api/signup/address-details?place_id=${encodeURIComponent(row.place_id)}&session=${session}`);
      if(mine !== picked) return;
      session = signupAddressSession();
      signupAddressChoice = place;
      input.value = place.address || row.label;
      input.setCustomValidity("");
      if(place.has_street_number) say("Indirizzo verificato", "success");
      else say("Indirizzo verificato. Se puoi, scegli un suggerimento con il numero civico.", "warning");
    }catch(e){ if(mine === picked) unavailable(); }
  }
  input.addEventListener("input", () => {
    signupAddressChoice = null;
    signupAddressNoMatch = false;
    picked++;
    clearTimeout(timer);
    if(signupAddressServiceDown) return;
    say("Inizia a scrivere e scegli l'indirizzo dai suggerimenti.");
    const q = input.value.trim();
    if(q.length < 4){ close(); return; }
    timer = setTimeout(async () => {
      const mine = ++asked;
      try{
        const rows = await api(`/api/signup/address-suggestions?q=${encodeURIComponent(q)}&session=${session}`);
        if(mine !== asked) return;
        list.classList.remove("hidden");
        if(!rows.length){
          signupAddressNoMatch = true;
          close();
          say("Nessun suggerimento trovato: puoi continuare con l'indirizzo scritto, completo di numero civico, CAP e città.", "warning");
          return;
        }
        list.innerHTML = rows.map((r, idx) => {
          const rest = r.label.split(", ");
          let main = rest.shift();
          if(rest[0] && /^\d/.test(rest[0])) main += ", " + rest.shift();
          return `<button type="button" class="gf-list-item" role="option" data-index="${idx}"><span class="gf-list-item__main"><strong>${esc(main)}</strong><small>${esc(rest.join(", "))}</small></span></button>`;
        }).join("");
        // mousedown: la scelta arriva prima che il campo perda il fuoco e chiuda l'elenco.
        list.querySelectorAll("[data-index]").forEach(btn => btn.addEventListener("mousedown", event => {
          event.preventDefault();
          choose(rows[Number(btn.dataset.index)]);
        }));
      }catch(e){
        if(mine === asked) unavailable();
      }
    }, 300);
  });
  input.addEventListener("keydown", event => {
    if(event.key === "Escape") close();
    if(event.key === "Enter"){
      const first = list.querySelector("[data-index]");
      if(first){ event.preventDefault(); first.dispatchEvent(new MouseEvent("mousedown", {cancelable:true})); }
    }
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}
function validateSignup(){
  if(!val("signupCompany")) return signupInvalid("signupCompany", "Inserisci il nome azienda.");
  if(!val("signupUser") || val("signupUser").length < 3) return signupInvalid("signupUser", "Inserisci un nome utente di almeno 3 caratteri.");
  if(!val("signupEmail") || !document.getElementById("signupEmail").checkValidity()) return signupInvalid("signupEmail", "Inserisci un'email valida per l'account.");
  const passwordCheck=passwordSecurityAssessment(val("signupPass"),passwordContextForSignup());
  if(!passwordCheck.acceptable) return signupInvalid("signupPass", passwordCheck.message);
  if(val("signupAddress").length < 5) return signupInvalid("signupAddress", "Inserisci la sede operativa.");
  if(!signupAddressChoice && !signupAddressServiceDown && !signupAddressNoMatch) return signupInvalid("signupAddress", "Scegli la sede operativa tra i suggerimenti.");
  return true;
}
async function requestPasswordReset(){
  try{
    const email = val("forgotEmail");
    const res = await api("/api/password-reset/request", {method:"POST", body:JSON.stringify({email})});
    toast(res.message || "Se l'email è associata a un account GiroFacile, riceverai un link per reimpostare la password.");
    toggleForgotPassword(false);
    set("forgotEmail", "");
  }catch(e){ alert(e.message); }
}

function resetTokenFromPath(){
  const m = window.location.pathname.match(/^\/reset-password\/([^/]+)$/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function showResetPasswordPanel(){
  const loginPanel = document.getElementById("loginPanel");
  const signupPanel = document.getElementById("signupPanel");
  const resetPanel = document.getElementById("resetPasswordPanel");
  const app = document.getElementById("app");
  const loginCard = document.getElementById("loginCard");
  if(app) app.classList.add("hidden");
  if(loginCard) loginCard.classList.remove("hidden");
  markAuthReady();
  if(loginPanel) loginPanel.classList.add("hidden");
  if(signupPanel) signupPanel.classList.add("hidden");
  if(resetPanel) resetPanel.classList.remove("hidden");
  const token = resetTokenFromPath();
  try{
    const info = await api(`/api/password-reset/${encodeURIComponent(token)}`);
    passwordResetContext = Array.isArray(info.password_context) ? info.password_context : [info.email || ""];
    passwordStrengthControllers.reset?.refresh();
    const help = document.getElementById("resetPasswordHelp");
    if(help) help.textContent = `Stai reimpostando la password per ${info.email || "il tuo account"}.`;
  }catch(e){
    const help = document.getElementById("resetPasswordHelp");
    if(help) help.textContent = "Link non valido o scaduto. Richiedi un nuovo recupero password.";
    const btn = document.getElementById("resetPasswordSubmitBtn");
    if(btn) btn.disabled = true;
  }
}

async function confirmPasswordReset(){
  try{
    const token = resetTokenFromPath();
    const password = val("resetPassword1");
    const password2 = val("resetPassword2");
    const passwordCheck=passwordSecurityAssessment(password,passwordResetContext);
    if(!passwordCheck.acceptable){ alert(passwordCheck.message); return; }
    if(password !== password2){ alert("Le password non coincidono"); return; }
    const res = await api("/api/password-reset/confirm", {method:"POST", body:JSON.stringify({token, password})});
    toast(res.message || "Password aggiornata correttamente.");
    setTimeout(()=>{ window.location.href = "/login"; }, 900);
  }catch(e){ alert(e.message); }
}
// Dati per Meta dell'iscrizione: consenso della casella, codice dell'evento e, solo con il consenso,
// il clic sull'annuncio (fbclid portato dalla landing nell'indirizzo) e il cookie _fbp del pixel, se c'è.
function signupMetaData(){
  const consent = !!document.getElementById("signupMetaConsent")?.checked;
  const eventId = (window.crypto?.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2))).slice(0, 60);
  const fbclid = new URLSearchParams(window.location.search).get("fbclid");
  const fbc = fbclid ? `fb.1.${Date.now()}.${fbclid.slice(0, 400)}` : null;
  const fbp = (document.cookie.match(/(?:^|;\s*)_fbp=([^;]+)/) || [])[1] || null;
  return {consent, eventId, fbc, fbp};
}
async function signup(){
  try{
    if(!validateSignup()) return;
    const plan = getSelectedPlan();
    const place = signupAddressChoice || {};
    const createBtn = document.getElementById("signupCreateBtn");
    if(createBtn){ createBtn.disabled = true; createBtn.textContent = "Creazione account..."; }
    // Casella facoltativa «Acconsento a comunicare a Meta la mia iscrizione» (15/12/2026).
    const meta = signupMetaData();
    await api("/api/signup", {method:"POST", body:JSON.stringify({
      meta_signup_consent: meta.consent,
      meta_event_id: meta.consent ? meta.eventId : null,
      meta_fbc: meta.consent ? meta.fbc : null,
      meta_fbp: meta.consent ? meta.fbp : null,
      company_name: val("signupCompany"),
      username: val("signupUser"),
      email: val("signupEmail"),
      password: val("signupPass"),
      plan: plan,
      company_address: place.street || val("signupAddress"),
      company_city: place.city || "",
      company_zip: place.zip || "",
      company_country: place.country || "Italia",
      company_sector: "distribution",
      // Le funzioni (finestre orarie, firma, foto, ZTL, sponda) non si scelgono più qui:
      // valgono le impostazioni predefinite, modificabili poi dalle Impostazioni.
    })});
    // Registrazione completata per le campagne Meta: con i cookie accettati o con la casella spuntata
    // (al massimo 1 secondo). Lo stesso event_id del server: Meta conta l'iscrizione una volta sola.
    window.GFMarketing?.rememberSignup?.(meta.eventId, meta.consent);
    await window.GFMarketing?.track?.("CompleteRegistration", {content_name: plan}, {eventID: meta.eventId, allow: meta.consent});
    // Nuovo account: si riparte da una pagina pulita, senza dati rimasti in memoria da un accesso precedente.
    // ?registrazione=ok: indirizzo usato dalla conversione personalizzata di Meta (vedi marketing-consent.js).
    window.location.href = "/dashboard?registrazione=ok";
  }catch(e){ alert(e.message); }
  finally{
    const createBtn = document.getElementById("signupCreateBtn");
    if(createBtn){ createBtn.disabled = false; createBtn.textContent = "Crea account gratuito →"; }
  }
}
// Un altro account collegato in un'altra scheda: questa si ricarica per non mescolare i dati dei due account.
window.addEventListener("storage", event => {
  if(event.key === "girofacile_account_name" && event.newValue && currentSessionUser?.username && event.newValue !== currentSessionUser.username) location.reload();
});
async function login(){
  try{
    const res = await api("/api/login", {method:"POST", body:JSON.stringify({username:val("loginUser"), password:val("loginPass")} )});
    if(res.redirect_url && res.redirect_url !== "/dashboard"){
      window.location.href = res.redirect_url;
      return;
    }
    await checkLogin();
  }catch(e){ alert(e.message); }
}
document.getElementById("logoutBtn").onclick = async () => { await api("/api/logout", {method:"POST", body:"{}"}); location.reload(); };



async function initApp(){
  if(window.GFCompanyAccess?.isCollaborator()) return GFCompanyAccess.initialize();
  const routeDateInput = document.getElementById("routeDate");
  if(routeDateInput){
    const today = todayIso();
    routeDateInput.min = today;
    if(!routeDateInput.value || routeDateInput.value < today) routeDateInput.value = today;
  }
  document.getElementById("fuelPrice")?.addEventListener("input", updateDashboardStats);
  initRoutePlanningGateV68();
  // Share only this startup's responses; later refreshes always request fresh data.
  const startupResources = {
    vehicles: api("/api/vehicles"),
    drivers: api("/api/drivers")
  };
  const dashboardReady = loadDashboardHome(startupResources);
  await Promise.all([loadSettingsV41(), loadUniversalFeaturesV89()]);
  // Dopo F5 si resta nella pagina in cui si era (scritta nell'indirizzo, es. #ordini).
  if(typeof restoreTabFromUrl==="function") restoreTabFromUrl(null);
  loadProfilePanel();
  initAddressAutocomplete();
  initResourceAvailabilityControls();

  const resourcesReady = Promise.allSettled([
    loadDeposits(), loadVehicles(startupResources.vehicles), loadDrivers(startupResources.drivers)
  ]).then(async results => {
    await refreshResourceAvailability();
    const failed = results.find(result => result.status === "rejected");
    if(failed) throw failed.reason;
  });
  const customersReady = (async () => {
    if(agentsFeatureEnabled()) await loadAgents();
    await Promise.all([loadCustomers(), loadCustomerPicker()]);
  })();
  const companyReady = (async () => {
    await loadCompanyProfile(false);
    await loadOnboardingStatus(true);
    window.GFTutor?.start();
  })();
  // A slow secondary section must not delay rendering the dashboard or the others.
  const results = await Promise.allSettled([
    dashboardReady, resourcesReady, customersReady, companyReady, loadNotificationsV30(false)
  ]);
  if(results.some(result => result.status === "rejected")){
    console.warn("Caricamento iniziale parziale", results.filter(result => result.status === "rejected"));
    toast("Alcuni dati non sono stati caricati. Riapri la sezione interessata per riprovare.");
  }
  startNotificationsPollV30();
  updateDashboardStats();
}




let resourcesAvailabilityCache = {vehicles:[], drivers:[]};

function setAvailabilityHint(id, text, state="muted"){
  const el = document.getElementById(id);
  if(!el) return;
  el.textContent = text || "";
  el.className = "gf-badge";
  el.dataset.status = {ok:"success", warn:"warning", error:"danger", busy:"warning"}[state] || "neutral";
}

function resourcesDateTimeReady(){
  return !!(val("routeDate") && val("routeStart"));
}

function routeDateIsValid(){
  const d = val("routeDate");
  const today = todayIso();
  return !!d && d >= today;
}

function enforceRouteDateMin(){
  const el = document.getElementById("routeDate");
  if(!el) return true;
  const today = todayIso();
  el.min = today;
  if(el.value && el.value < today){
    el.value = today;
    toast("Non puoi programmare un giro in una data precedente a oggi.");
    return false;
  }
  return true;
}

function renderResourceSelects(){
  const vehicleSel = document.getElementById("routeVehicle");
  const driverSel = document.getElementById("routeDriver");
  const ready = resourcesDateTimeReady();
  const selectedVehicle = vehicleSel ? String(vehicleSel.value || "") : "";
  const selectedDriver = driverSel ? String(driverSel.value || "") : "";

  if(vehicleSel){
    vehicleSel.disabled = !ready;
    if(!ready){
      vehicleSel.innerHTML = `<option value="">Seleziona prima l'orario</option>`;
      setAvailabilityHint("vehicleAvailabilityHint", "Seleziona prima data e orario di partenza", "muted");
    }else{
      vehicleSel.innerHTML = `<option value="">Nessun mezzo</option>`;
      const rows = resourcesAvailabilityCache.vehicles?.length ? resourcesAvailabilityCache.vehicles : vehiclesCache.map(v=>({...v, available:true, status:"Disponibile"}));
      rows.forEach(v=>{
        const until = !v.available && v.busy?.busy_until ? ` fino alle ${v.busy.busy_until}` : "";
        const label = `${v.nome || "Mezzo"}${v.targa ? " · " + v.targa : ""} · ${v.status || (v.available ? "Disponibile" : "In uso")}${until}`;
        const isSelected = String(v.id) === selectedVehicle;
        vehicleSel.innerHTML += `<option value="${v.id}" ${v.available || isSelected ? "" : "disabled"} ${isSelected ? "selected" : ""}>${esc(label)}</option>`;
      });
      if(selectedVehicle && !vehicleSel.value) vehicleSel.value = selectedVehicle;
      const busy = rows.filter(v=>!v.available).length;
      setAvailabilityHint("vehicleAvailabilityHint", busy ? `${busy} mezzo/i non disponibili nell'orario selezionato` : "Tutti i mezzi risultano disponibili", busy ? "warn" : "ok");
    }
    // V89.5.1: sincronizza sempre il pannello energia con il mezzo selezionato,
    // anche dopo il refresh delle disponibilità che ricostruisce il <select>.
    updateRouteEnergyPricingV895();
  }

  if(driverSel){
    driverSel.disabled = !ready;
    if(!ready){
      driverSel.innerHTML = `<option value="">Seleziona prima l'orario</option>`;
      setAvailabilityHint("driverAvailabilityHint", "Seleziona prima data e orario di partenza", "muted");
    }else{
      driverSel.innerHTML = `<option value="">Nessun autista assegnato</option>`;
      const rows = resourcesAvailabilityCache.drivers?.length ? resourcesAvailabilityCache.drivers : driversCache.map(d=>({...d, full_name: driverFullName(d), available:true, status:"Disponibile"}));
      rows.forEach(d=>{
        const name = d.full_name || driverFullName(d);
        const until = !d.available && d.busy?.busy_until ? ` fino alle ${d.busy.busy_until}` : "";
        const label = `${name}${d.patente ? " · " + d.patente : ""} · ${d.status || (d.available ? "Disponibile" : "In servizio")}${until}`;
        const isSelected = String(d.id) === selectedDriver;
        driverSel.innerHTML += `<option value="${d.id}" ${d.available || isSelected ? "" : "disabled"} ${isSelected ? "selected" : ""}>${esc(label)}</option>`;
      });
      if(selectedDriver && !driverSel.value) driverSel.value = selectedDriver;
      const busy = rows.filter(d=>!d.available).length;
      setAvailabilityHint("driverAvailabilityHint", busy ? `${busy} autista/i non disponibili nell'orario selezionato` : "Tutti gli autisti risultano disponibili", busy ? "warn" : "ok");
    }
  }
}

async function refreshResourceAvailability(){
  const vehicleSel = document.getElementById("routeVehicle");
  const driverSel = document.getElementById("routeDriver");

  enforceRouteDateMin();

  if(!resourcesDateTimeReady()){
    resourcesAvailabilityCache = {vehicles:[], drivers:[]};
    renderResourceSelects();
    return;
  }

  if(vehicleSel) vehicleSel.disabled = true;
  if(driverSel) driverSel.disabled = true;
  setAvailabilityHint("vehicleAvailabilityHint", "Controllo disponibilità mezzi...", "muted");
  setAvailabilityHint("driverAvailabilityHint", "Controllo disponibilità autisti...", "muted");

  try{
    resourcesAvailabilityCache = await api(`/api/resources/availability?data_giro=${encodeURIComponent(val("routeDate"))}&orario=${encodeURIComponent(val("routeStart"))}${globalThis.GFFleetPlanning?.active()?"&preview_minutes=1":""}`);
  }catch(e){
    resourcesAvailabilityCache = {vehicles: vehiclesCache.map(v=>({...v, available:true, status:"Disponibile"})), drivers: driversCache.map(d=>({...d, full_name: driverFullName(d), available:true, status:"Disponibile"}))};
    setAvailabilityHint("vehicleAvailabilityHint", "Disponibilità non verificata", "warn");
    setAvailabilityHint("driverAvailabilityHint", "Disponibilità non verificata", "warn");
  }
  renderResourceSelects();
  globalThis.GFFleetPlanning?.refresh();
  updateRoutePlanningGateV68();
}

function initResourceAvailabilityControls(){
  const dateEl = document.getElementById("routeDate");
  const startEl = document.getElementById("routeStart");
  dateEl?.addEventListener("change", refreshResourceAvailability);
  startEl?.addEventListener("change", refreshResourceAvailability);
  renderResourceSelects();
}




/* v68 - Pianificazione guidata: prima dettagli giro, poi inserimento clienti */
let customerPlanningStepOpenedV68 = false;

function routePlanningMissingFieldsV68(){
  const missing = [];
  if(!val("routeDate") || !routeDateIsValid()) missing.push("data");
  if(!val("routeStart") || routeStartInPast()) missing.push("orario partenza");
  if(!val("routeDeposit")) missing.push("deposito");
  if(globalThis.GFFleetPlanning?.active()) return missing.concat(GFFleetPlanning.missing());
  missing.push(...(globalThis.GFDriverSchedules?.missing()||[]));
  if(!val("routeVehicle")) missing.push("mezzo");
  if(!val("routeDriver")) missing.push("autista");
  const vehicle = vehiclesCache.find(v=>String(v.id)===String(val("routeVehicle")));
  const fuelType = vehicle?.alimentazione || "gasolio";
  const fuel = parseFloat(val("fuelPrice") || "0");
  const electricity = parseFloat(val("electricityPrice") || "0");
  if(fuelType !== "elettrico" && (!fuel || fuel <= 0)) missing.push("prezzo carburante");
  if(["elettrico","ibrido_plugin_benzina","ibrido_plugin_diesel"].includes(fuelType) && (!electricity || electricity <= 0)) missing.push("prezzo energia");
  return missing;
}

// Partenza nella data di oggi a un orario già passato o uguale a quello attuale: non ammessa.
function routeStartInPast(){
  const date = val("routeDate"), start = val("routeStart");
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
  if(!date || !start || date !== today) return false;
  const [hours, minutes] = start.split(":").map(Number);
  return hours * 60 + minutes <= now.getHours() * 60 + now.getMinutes();
}
// Errore subito sotto il campo, appena l'orario è completo (stessa scritta rossa dei campi obbligatori).
function checkRouteStartTime(){
  const input = document.getElementById("routeStart");
  if(!input) return false;
  const past = routeStartInPast();
  input.setCustomValidity(past ? "Orario già passato: scegli un orario successivo a quello attuale." : "");
  if(past) input.checkValidity();
  else input.closest(".gf-field")?.removeAttribute("data-invalid");
  return !past;
}

function routePlanningDetailsCompleteV68(){
  return routePlanningMissingFieldsV68().length === 0;
}

// Keep the visual checklist aligned with the existing planning validation.
function renderPlanningCompletion(missing){
  const items = [
    ["Nome giro", true, val("routeName").trim() ? "Completato" : "Nome automatico"],
    ["Data", !missing.includes("data")],
    ["Orario partenza", !missing.includes("orario partenza")],
    ["Mezzo", !missing.includes("mezzo")],
    ["Autista", !missing.includes("autista")]
  ];
  if(missing.includes("deposito")) items.push(["Deposito", false]);
  if(missing.includes("prezzo carburante")) items.push(["Carburante", false]);
  if(missing.includes("prezzo energia")) items.push(["Energia", false]);
  if(globalThis.GFFleetPlanning?.active())items.push(["Durata dei giri", !missing.includes("durata massima dei giri (entro la giornata)")]);
  const checklist = document.getElementById("planningChecklist");
  if(checklist) checklist.innerHTML = items.map(([label, done, detail]) =>
    `<span class="gf-badge" data-status="${done ? 'success' : 'warning'}"><span aria-hidden="true">${done ? '✓' : '!'}</span> ${label} · ${detail || (done ? 'Completato' : 'Da completare')}</span>`
  ).join("");
  const basicDone = [!missing.includes("data"), !missing.includes("orario partenza")];
  const resourceDone = ["deposito", "mezzo", "autista", "prezzo carburante", "prezzo energia", "durata massima dei giri (entro la giornata)"].every(field=>!missing.includes(field));
  const states = [basicDone.every(Boolean) ? "complete" : basicDone.some(Boolean) ? "partial" : "", resourceDone ? "complete" : "", "complete"];
  states.forEach((state, i)=>{
    const badge = document.getElementById(`planStepStatus${i+1}`);
    if(badge){
      badge.className = "gf-badge";
      badge.dataset.status = state === "complete" ? "success" : state === "partial" ? "warning" : "neutral";
      badge.textContent = state === "complete" ? "Completato" : state === "partial" ? "Quasi completato" : "Da completare";
    }
  });
  const title = document.getElementById("planningCompletionTitle");
  if(title) title.textContent = missing.length ? "Cosa manca?" : "Pronto per le consegne";
}

function advanceRoutePlanning(){
  if(customerDirectoryPlanning){showTab("clienti");return;}
  if(globalThis.GFOrderPlanning?.active()){GFOrderPlanning.proceed();return;}
  const missing = routePlanningMissingFieldsV68();
  if(!missing.length){ openCustomerPlanningStep(); return; }
  const fields = {data:"routeDate", "orario partenza":"routeStart", deposito:"routeDeposit", mezzo:"routeVehicle", autista:"routeDriver", "prezzo carburante":"fuelPrice", "prezzo energia":"electricityPrice"};
  updateRoutePlanningGateV68();
  if(globalThis.GFFleetPlanning?.active())Object.assign(fields,{mezzo:"fleetVehicle0",autista:"fleetDriver0","prezzo carburante":"fleetFuel0","prezzo energia":"fleetElectric0","durata massima dei giri (entro la giornata)":"fleetDuration0"});
  const target = document.getElementById(fields[missing[0]]);
  if(target?.closest('details'))target.closest('details').open=true;
  target?.scrollIntoView({behavior:"smooth", block:"center"});
  target?.focus({preventScroll:true});
}

let customerDirectoryPlanning=false;
// Finestra «Aggiungi clienti» con filtri e scelta multipla: planning-pickers.js.
function openPlanningCustomerPicker(){
  globalThis.GFPlanningPickers?.openCustomers();
}
function updateRoutePlanningGateV68(){
  const btn = document.getElementById("openCustomerStepBtn");
  const hint = document.getElementById("routePlanningGateHint");
  const picker = document.getElementById("customerPlanningStep");
  const workbench = document.getElementById("deliveryWorkbenchStep");
  const missing = routePlanningMissingFieldsV68();
  const ready = missing.length === 0;
  // «Elimina» e «Calcola percorso» compaiono solo con i dati del giro completi
  // (data, orario, deposito, almeno un mezzo con autista, carburante).
  const actions = document.getElementById("routePlanningActions");
  if(actions) actions.hidden = !ready;
  if(btn){
    btn.disabled = false;
    btn.textContent = ready ? (customerPlanningStepOpenedV68 ? "Clienti aperti" : "Inserisci clienti") : "Completa dati giro";
  }
  if(hint){
    hint.textContent = ready ? "Dati giro completi: puoi selezionare i clienti e preparare il percorso." : `Campi mancanti: ${missing.join(", ")}.`;
    hint.className = "gf-badge";
    hint.dataset.status = ready ? "success" : "warning";
  }
  updateAutoRouteName();
  syncPlanningModeCards();
  renderPlanningCompletion(missing);
  if(customerDirectoryPlanning){
    if(btn)btn.textContent='Modifica selezione clienti';
    if(ready&&hint)hint.textContent='Clienti selezionati: completa le quantità e calcola il percorso.';
    picker?.classList.add("hidden");
    // I clienti scelti si vedono subito, anche prima di completare i dati del giro.
    workbench?.classList.remove("hidden");
  }else if(!ready){
    customerPlanningStepOpenedV68 = false;
    picker?.classList.add("hidden");
    workbench?.classList.add("hidden");
  }else if(customerPlanningStepOpenedV68){
    // Il vecchio pannello «Seleziona clienti» non esiste più: resta la tabella delle consegne.
    workbench?.classList.remove("hidden");
  }
  globalThis.GFOrderPlanning?.gate();
}

function openCustomerPlanningStep(){
  if(customerDirectoryPlanning){showTab("clienti");return;}
  if(!routePlanningDetailsCompleteV68()){
    updateRoutePlanningGateV68();
    alert("Completa prima tutti i dati del giro: data, orario, deposito, mezzo, autista e prezzo carburante.");
    return;
  }
  customerPlanningStepOpenedV68 = true;
  updateRoutePlanningGateV68();
  loadCustomerPicker();
  document.getElementById("deliveryWorkbenchStep")?.scrollIntoView({behavior:"smooth", block:"start"});
}

// Pianificazione (layout C4): presentazione collegata ai campi esistenti, nessuna logica nuova di calcolo.
// Tabella delle fermate apribile dalla testata del giro.
function toggleRouteStopsTable(button){
  const area = document.getElementById(button.getAttribute("aria-controls"));
  const open = button.getAttribute("aria-expanded") !== "true";
  if(area) area.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? "Nascondi le fermate" : "Visiona tutte le fermate";
}

// I due chip "Un solo mezzo / Più mezzi" comandano la scelta esistente #planningMode.
function selectPlanningModeCard(value){
  const select = document.getElementById("planningMode");
  if(value==='fleet' && !requirePlanFeature('has_fleet_planning','La suddivisione automatica su più mezzi')) return;
  if(!select || select.value === value) return syncPlanningModeCards();
  select.value = value;
  select.dispatchEvent(new Event("change", {bubbles:true}));
  syncPlanningModeCards();
}
function syncPlanningModeCards(){
  if(typeof document.querySelectorAll !== "function") return;
  const mode = val("planningMode") || "single";
  document.querySelectorAll("[data-planning-mode-card]").forEach(chip=>{
    chip.setAttribute("aria-pressed", String(chip.dataset.planningModeCard === mode));
  });
}

// Schede del riquadro "Mezzi, autisti e costi".
function selectPlanningTab(tab){
  tab.closest('[role="tablist"]').querySelectorAll('[role="tab"]').forEach(t=>{
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(t.getAttribute("aria-controls"));
    if(panel) panel.hidden = !on;
  });
}

// Nome automatico del giro: data · autista · zona più frequente tra le fermate.
// Con più mezzi il nome base è la data: il server aggiunge l'autista di ogni giro.
function routeZoneLabel(){
  const counts = new Map();
  const stops = typeof deliveries !== "undefined" ? deliveries : [];
  const customers = typeof customersCache !== "undefined" ? customersCache : [];
  stops.forEach(d=>{
    let zone = (customers.find(c=>String(c.id)===String(d.customer_id))?.comune || "").trim();
    if(!zone){
      // Gli indirizzi geocodificati finiscono con il Paese ("…, 84016 Pagani SA, Italia"): la zona è la parte prima.
      const parts = String(d.indirizzo || "").split(",").map(x=>x.trim()).filter(x=>x && !/^(italia|italy)$/i.test(x));
      zone = (parts.length > 1 ? parts[parts.length - 1] : "").replace(/\b\d{5}\b/g, "").replace(/\b[A-Z]{2}\b$/, "").replace(/\(.*?\)/g, "").trim();
    }
    if(zone) counts.set(zone, (counts.get(zone) || 0) + 1);
  });
  // A parità di fermate vince l'ordine alfabetico: l'ottimizzazione che riordina le tappe non cambia il nome.
  return [...counts.entries()].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0], "it"))[0]?.[0] || "";
}
function updateAutoRouteName(){
  const value = val("routeDate");
  const date = value ? new Date(value + "T12:00:00") : null;
  const weekday = date ? date.toLocaleDateString("it-IT", {weekday:"short"}).replace(".", "") : "";
  const day = date ? weekday.charAt(0).toUpperCase() + weekday.slice(1) + " " + date.toLocaleDateString("it-IT", {day:"2-digit", month:"2-digit"}) : "";
  const fleet = globalThis.GFFleetPlanning?.active();
  const drivers = typeof driversCache !== "undefined" ? driversCache : [];
  const chosen = drivers.find(d=>String(d.id)===String(val("routeDriver")));
  const driver = chosen && typeof driverFullName === "function" ? driverFullName(chosen) : "";
  const zone = routeZoneLabel();
  const name = fleet ? day : [day, driver, zone].filter(Boolean).join(" · ");
  const input = document.getElementById("routeName");
  if(input) input.value = name;
  const title = document.getElementById("routeAutoNameTitle");
  if(title) title.textContent = fleet ? (day ? day + " · un giro per ogni autista" : "Un giro per ogni autista") : (name || "Giro consegne");
  const kicker = document.getElementById("routeAutoKicker");
  if(kicker) kicker.textContent = (fleet ? "Nuovi giri" : "Nuovo giro") + (date ? " · " + date.toLocaleDateString("it-IT", {weekday:"long", day:"numeric", month:"long"}) : "");
}

function closeCustomerPlanningStep(){
  customerPlanningStepOpenedV68 = false;
  document.getElementById("customerPlanningStep")?.classList.add("hidden");
  document.getElementById("deliveryWorkbenchStep")?.classList.add("hidden");
  updateRoutePlanningGateV68();
}

function initRoutePlanningGateV68(){
  ["routeName","routeDate","routeStart","routeDeposit","routeVehicle","routeDriver","fuelPrice","electricityPrice","returnDepot"].forEach(id=>{
    const el = document.getElementById(id);
    if(!el || el.dataset.gfGateBound === "1") return;
    el.dataset.gfGateBound = "1";
    if(id === "routeStart" || id === "routeDate"){
      el.addEventListener("input", checkRouteStartTime);
      el.addEventListener("change", checkRouteStartTime);
    }
    el.addEventListener("input", updateRoutePlanningGateV68);
    el.addEventListener("change", updateRoutePlanningGateV68);
    if(id === "routeVehicle"){
      el.addEventListener("change", updateRouteEnergyPricingV895);
    }
  });
  checkRouteStartTime();
  updateRoutePlanningGateV68();
  updateRouteEnergyPricingV895();
  // Con la pagina aperta l'orario scelto può diventare passato: si ricontrolla ogni 30 secondi.
  if(!initRoutePlanningGateV68.timer){
    initRoutePlanningGateV68.timer = setInterval(()=>{
      const input = document.getElementById("routeStart");
      if(!input?.value || input.closest(".tab")?.classList.contains("hidden")) return;
      const wasValid = !input.validationMessage;
      if(checkRouteStartTime() !== wasValid) updateRoutePlanningGateV68();
    }, 30000);
  }
}

function fmtEuro(v){ return "€ " + (Number(v||0)).toFixed(1).replace(".", ","); }
function fmtKm(v){ return (Number(v||0)).toFixed(1).replace(".", ",") + " km"; }
function todayIso(){
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,"0");
  const day = String(d.getDate()).padStart(2,"0");
  return `${y}-${m}-${day}`;
}
function routeProgressPercent(r){
  const fromDriver = Number(r.progress_percent || 0);
  if(fromDriver > 0) return Math.max(0, Math.min(100, fromDriver));
  try{
    if(r.status !== "in_corso") return 0;
    const now = new Date();
    const [sh,sm] = String(r.orario_partenza||"00:00").split(":").map(Number);
    const [eh,em] = String(r.orario_rientro_stimato||r.orario_partenza||"00:00").split(":").map(Number);
    const start = sh*60+(sm||0), end = eh*60+(em||0), cur = now.getHours()*60+now.getMinutes();
    if(end <= start) return 40;
    return Math.max(8, Math.min(95, Math.round(((cur-start)/(end-start))*100)));
  }catch(e){ return 0; }
}

function renderEmptyDashList(text, illustration){
  if(!illustration) return `<div class="gf-empty"><p>${esc(text)}</p></div>`;
  const descriptions = {
    scheduled: 'I giri pianificati appariranno qui, pronti per la partenza.',
    progress: 'Segui qui i giri avviati e lo stato delle consegne.',
    completed: 'I giri completati oggi appariranno qui.'
  };
  return `<div class="gf-empty"><img src="/static/design-system/icons/empty.svg" alt="" width="48" height="30"><p><strong>${esc(text)}</strong></p><p>${descriptions[illustration]}</p></div>`;
}
function gfWidth5(value){ return Math.max(0, Math.min(100, Math.round((Number(value)||0) / 5) * 5)); }
// Dal riquadro "Nessun giro in corso" si parte dagli ordini o dai clienti; senza configurazione si va all'Azienda.
function dashboardEmptyRouteAction(source="ordini"){
  if(typeof isWorkspaceOperationalV49==="function" && !isWorkspaceOperationalV49()){
    showTab("company");
    return;
  }
  if(source==="clienti"){showTab("clienti");return;}
  // La scelta è già fatta qui («Dagli ordini»): niente seconda domanda nel pop-up «Da dove vuoi partire?».
  if(typeof planningStartOptions!=="function"||planningStartOptions().orders){showTab("ordini");return;}
  openPlanningSelection();
}

function renderGFReferenceDashboardHero(summary){
  const root=document.getElementById("gfRefHeroWrap");
  if(!root) return Promise.resolve();
  const get=id=>document.getElementById(id);
  const txt=(id,value)=>{const n=get(id);if(n)n.textContent=String(value);};
  const drawing=get("gfRefRouteDrawing"),list=get("gfRefStopList"),bar=get("gfRefProgressBar"),issues=get("gfRefMissed");
  const emptyState=get("gfRefEmptyState"),operationalDetail=get("gfRefOperationalDetail"),legend=get("gfRefRouteLegend");
  // Finché i dati non arrivano la colonna mostra solo "Caricamento": niente valori vuoti del giro in corso.
  const loading=get("gfRefDetailLoading");
  if(loading)loading.classList.add("hidden");
  // Ogni apertura/invocazione sostituisce la mappa precedente senza duplicarla.
  const version=(Number(root.dataset.gfRefRenderVersion)||0)+1;
  root.dataset.gfRefRenderVersion=String(version);
  window.GiroFacileDashboardMap?.reset();
  root.classList.toggle("has-route",!!summary);
  root.classList.toggle("is-empty",!summary);
  if(emptyState)emptyState.classList.toggle("hidden",!!summary);
  if(operationalDetail)operationalDetail.classList.toggle("hidden",!summary);
  if(legend)legend.classList.toggle("hidden",!summary);
  window.GFDashboardMobile?.renderHero(summary,typeof isWorkspaceOperationalV49!=="function"||isWorkspaceOperationalV49());
  if(!summary){
    txt("gfRefRouteTitle","La tua area operativa");
    txt("gfRefRouteSubtitle","Mappa dell’area operativa dell’azienda");
    txt("gfRefRouteStatus","Area operativa");
    const canPlan=typeof isWorkspaceOperationalV49!=="function" || isWorkspaceOperationalV49();
    txt("gfRefEmptyDescription",canPlan
      ?"Quando un autista avvia un giro, qui vedrai mezzo, avanzamento e fermate in tempo reale."
      :"Completa il profilo aziendale e le impostazioni per iniziare a pianificare le consegne.");
    txt("gfRefEmptyChoicesTitle",canPlan?"Da dove vuoi partire?":"Prima di pianificare");
    txt("gfRefEmptyActionLabel","Completa la configurazione");
    const choices=get("gfRefEmptyChoices"),setup=get("gfRefEmptySetup");
    if(choices)choices.hidden=!canPlan;
    if(setup)setup.hidden=canPlan;
    txt("gfRefDriver","—");txt("gfRefVehicle","—");
    txt("gfRefCompleted","0 su 0");txt("gfRefRemaining","0 da fare");
    if(drawing)drawing.innerHTML='<div class="gf-empty"><p>Caricamento della mappa dell’area operativa…</p></div>';
    if(list)list.innerHTML="";if(bar)bar.innerHTML="";if(issues)issues.innerHTML="";
    const user=typeof currentSessionUser!=="undefined"?(currentSessionUser||{}):{};
    const location={city:user.company_city||"",address:user.company_address||"",zip:user.company_zip||"",country:user.company_country||"Italia"};
    const depositsRequest=typeof api==="function"
      ? Promise.resolve().then(()=>api("/api/deposits")).catch(()=>[])
      : Promise.resolve([]);
    return depositsRequest.then(deposits=>{
      if(!root.isConnected || root.dataset.gfRefRenderVersion!==String(version) || root.classList.contains("has-route"))return;
      window.GFDashboardMobile?.updateDepot(Array.isArray(deposits)?deposits:[],location);
      if(window.GiroFacileDashboardMap?.renderEmpty){
        return Promise.resolve(window.GiroFacileDashboardMap.renderEmpty(drawing,{...location,deposits:Array.isArray(deposits)?deposits:[]}))
          .catch(error=>{
            if(root.dataset.gfRefRenderVersion!==String(version))return;
            if(drawing)drawing.innerHTML='<div class="gf-empty"><p>Mappa temporaneamente non disponibile.</p></div>';
            console.warn("Mappa area operativa",error);
          });
      }
      if(drawing)drawing.innerHTML='<div class="gf-empty"><p>Mappa temporaneamente non disponibile.</p></div>';
    });
  }
  txt("gfRefRouteTitle",summary.nome || "Giro consegne");
  txt("gfRefRouteSubtitle","Mappa geografica del giro, con fermate e stato delle consegne");
  txt("gfRefRouteStatus","In corso");
  txt("gfRefDriver",summary.driver_name || "Da assegnare");
  txt("gfRefVehicle",summary.vehicle_name || "Da assegnare");
  const total=Math.max(0,Number(summary.consegne_count)||0);
  const done=Math.max(0,Number(summary.completed_count)||0);
  const missed=Math.max(0,Number(summary.missed_count)||0);
  const remaining=Math.max(0,total-done-missed);
  txt("gfRefCompleted",`${done} su ${total}`);
  txt("gfRefRemaining",`${remaining} da fare`);
  if(bar){
    const d=total?Math.min(100,100*done/total):0;
    const m=total?Math.min(100-d,100*missed/total):0;
    bar.innerHTML=`<span class="gf-progress__done" data-gf-width="${gfWidth5(d)}"></span><span class="gf-progress__miss" data-gf-width="${gfWidth5(m)}"></span>`;
    bar.setAttribute("aria-label",`${done} completate, ${missed} mancate, ${remaining} da fare`);
  }
  if(issues)issues.innerHTML=missed?`<span class="gf-badge" data-status="danger">${missed} mancat${missed===1?"a":"e"}</span>`:"";
  if(drawing)drawing.innerHTML='<div class="gf-empty"><p>Caricamento delle fermate…</p></div>';
  if(list)list.innerHTML="";
  const routeId=Number(summary.id);
  if(!Number.isSafeInteger(routeId) || routeId<=0)return Promise.resolve();
  const routeRequest = api(`/api/routes/${routeId}`);
  // Start map data and the library now, while the delivery detail is in flight.
  if(drawing && window.GiroFacileDashboardMap?.render){
    const deliveriesRequest = routeRequest.then(route => Array.isArray(route.consegne) ? route.consegne : []);
    window.GiroFacileDashboardMap.render(routeId, deliveriesRequest, drawing);
  }
  return routeRequest.then(route=>{
    if(!root.isConnected || !root.classList.contains("has-route") || root.dataset.gfRefRenderVersion!==String(version))return;
    const rows=Array.isArray(route.consegne)?route.consegne.slice():[];
    rows.sort((a,b)=>(Number(a.ordine)||0)-(Number(b.ordine)||0));
    if(!rows.length){
      if(drawing)drawing.innerHTML='<div class="gf-empty"><p>Non sono presenti fermate per questo giro.</p></div>';
      return;
    }
    const maxShown=6,shown=rows.slice(0,maxShown);
    const status=d=>["completata","consegnata","completed"].includes(String(d.delivery_status||d.status||"").toLowerCase())?"done":["mancata","non_consegnata","missed"].includes(String(d.delivery_status||d.status||"").toLowerCase())?"miss":"todo";
    // La mappa disegna solo strade salvate e coordinate autentiche.
    // La lista operativa continua a utilizzare i dati/stati del giro.
    if(list){
      list.innerHTML=shown.map((d,i)=>{
        const st=status(d),name=d.cliente_nome||`Fermata ${i+1}`;
        return `<li class="gf-stop${st==="todo"?"":" is-"+st}" data-gf-ref-stop="${i}" tabindex="0"><span class="gf-stop__number">${st==="done"?"✓":i+1}</span><span class="gf-stop__main"><span class="gf-stop__name">${esc(name)}</span></span><span class="gf-badge" data-status="${st==="done"?"success":st==="miss"?"danger":"neutral"}">${st==="done"?"Completata":st==="miss"?"Mancata":"Da fare"}</span></li>`;
      }).join("")+(rows.length>maxShown?`<li class="gf-stop"><span class="gf-stop__main"><span class="gf-stop__meta">Altre ${gfCount(rows.length-maxShown,"fermata disponibile","fermate disponibili")} nel controllo giro</span></span></li>`:"");
    }
    const highlight=(id,on)=>root.querySelectorAll(`[data-gf-ref-stop="${id}"]`).forEach(el=>el.classList.toggle(el.classList.contains("gf-stop")?"is-highlighted":"hl",on));
    root.querySelectorAll("[data-gf-ref-stop]").forEach(el=>{
      const i=el.getAttribute("data-gf-ref-stop");
      el.addEventListener("mouseenter",()=>highlight(i,true));
      el.addEventListener("mouseleave",()=>highlight(i,false));
      el.addEventListener("focus",()=>highlight(i,true));
      el.addEventListener("blur",()=>highlight(i,false));
      // Da lista a mappa: clic su una fermata apre il relativo segnaposto.
      if(el.matches("#gfRefStopList [data-gf-ref-stop]")){
        el.addEventListener("click",()=>window.GiroFacileDashboardMap?.focusStop(i));
        el.addEventListener("keydown",event=>{
          if(event.key==="Enter" || event.key===" "){
            event.preventDefault();
            window.GiroFacileDashboardMap?.focusStop(i);
          }
        });
      }
    });
  }).catch(e=>{
    if(!root.isConnected || root.dataset.gfRefRenderVersion!==String(version))return;
    if(drawing)drawing.innerHTML='<div class="gf-empty"><p>Dettaglio fermate temporaneamente non disponibile. Apri il controllo giro per riprovare.</p></div>';
    console.warn("Dettaglio dashboard",e);
  });
}

async function loadDashboardHome(startupResources = {}){
  const dash = document.getElementById("tab-dashboard");
  if(!dash) return;
  const request = (loadDashboardHome.request || 0) + 1;
  loadDashboardHome.request = request;
  window.GFDashboardMobile?.loading();
  try{
    const operationalRequest = api("/api/routes/operativi");
    // The active route has its own critical path: do not wait for history or KPIs.
    operationalRequest.then(operational => {
      if(request !== loadDashboardHome.request) return;
      return renderGFReferenceDashboardHero(operational.find(route => route.status === 'in_corso') || null);
    }).catch(error => {
      if(request !== loadDashboardHome.request) return;
      console.warn("Giro operativo dashboard", error);
      const loading = document.getElementById("gfRefDetailLoading");
      if(loading && !loading.classList.contains("hidden")) loading.textContent = "Giro non disponibile. Ricarica la pagina per riprovare.";
    });
    const [routes, operational, vehicles, drivers, completedDeliveriesSummary] = await Promise.all([
      api("/api/routes"),
      operationalRequest,
      startupResources.vehicles ?? api("/api/vehicles"),
      startupResources.drivers ?? api("/api/drivers"),
      api("/api/dashboard/completed-deliveries-today")
    ]);
    if(request !== loadDashboardHome.request) return;
    const today = todayIso();
    const todayScheduled = operational.filter(r=>r.status==='programmato' && r.data_giro===today);
    const inProgressRoutes = operational.filter(r=>r.status==='in_corso');
    const completedToday = routes.filter(r=>r.status==='completato' && r.data_giro===today);

    // KPI distinto dai "Giri completati oggi": conta gli eventi di consegna
    // realmente completati oggi, anche quando il giro è ancora in corso.
    const completedDeliveriesToday = Number(completedDeliveriesSummary?.count) || 0;
    const busyDrivers = drivers.filter(d=>(d.stato || "Disponibile")==="In servizio").length;
    const busyVehicles = vehicles.filter(v=>(v.stato || "Disponibile")==="In uso").length;

    const setText = (id,val)=>{ const x=document.getElementById(id); if(x) x.textContent=val; };
    setText("dashTodayScheduled", todayScheduled.length);
    // Deve combaciare con il pannello “Giri in corso” sotto: conta tutti i giri operativi attualmente in corso.
    setText("dashTodayProgress", inProgressRoutes.length);
    setText("dashTodayCompletedDeliveries", completedDeliveriesToday);
    setText("dashBusyDrivers", busyDrivers);
    setText("gfRefDriverCountMeta", `su ${drivers.length}`);
    setText("dashBusyVehicles", busyVehicles);
    setText("gfRefVehicleCountMeta", `su ${vehicles.length}`);
    window.GFDashboardMobile?.updateResources(drivers,vehicles);

    // Dashboard semplificata: grafici e attività recenti rimossi per ridurre confusione.

    // Solo i giri da oggi in poi, dal più vicino: quelli di date passate mai avviati
    // non sono "programmati" e vengono segnalati a parte.
    const programmed = operational.filter(r=>r.status==='programmato');
    const scheduled = programmed.filter(r=>!r.data_giro || r.data_giro>=today)
      .sort((a,b)=>`${a.data_giro||'9999'} ${a.orario_partenza||''}`.localeCompare(`${b.data_giro||'9999'} ${b.orario_partenza||''}`));
    const overdueScheduled = programmed.length - scheduled.length;
    const lateToday = scheduled.filter(r=>r.late_start && r.late_start.state !== 'non_avviato');
    const progress = inProgressRoutes;
    setText("dashScheduledBadge", scheduled.length);
    setText("dashInProgressBadge", progress.length);
    setText("dashCompletedBadge", completedToday.length);
    const scheduledBox=document.getElementById("dashScheduledList");
    const progressBox=document.getElementById("dashProgressList");
    const completedBox=document.getElementById("dashCompletedList");
    renderLogisticsDashboardV50([...(operational || []), ...(routes || [])]);
    // Niente riquadri: lo stato è sulla riga del giro, in fondo alla card un riepilogo con piccoli badge.
    if(scheduledBox) scheduledBox.innerHTML = scheduled.slice(0,3).map(r=>dashRouteItem(r,'scheduled')).join("") || renderEmptyDashList("Nessun giro programmato.", "scheduled");
    const issuesBox=document.getElementById("dashScheduledIssues");
    if(issuesBox){
      const late=lateToday.filter(r=>r.late_start.state==='in_ritardo').length, reschedule=lateToday.length-late;
      issuesBox.innerHTML=(reschedule?`<span class="gf-badge" data-status="danger" data-dot data-late-start-dashboard title="Giri di oggi da riprogrammare: aprili per spostare la partenza o riprogrammarli">${reschedule} da riprogrammare</span>`:'')
        +(late?`<span class="gf-badge" data-status="warning" data-dot data-late-start-dashboard title="Giri di oggi non partiti in orario">${late} in ritardo</span>`:'')
        +(overdueScheduled?`<span class="gf-badge" data-status="warning" data-dot title="Giri di date passate mai avviati: aprili per riprogrammarli o eliminarli">${overdueScheduled} non avviat${overdueScheduled===1?'o':'i'}</span>`:'');
    }
    if(progressBox) progressBox.innerHTML = progress.slice(1,3).map(r=>dashRouteItem(r,'progress')).join("");
    document.getElementById("gfRefOtherActive")?.classList.toggle("hidden", progress.length <= 1);
    if(completedBox) completedBox.innerHTML = completedToday.slice(0,3).map(r=>dashRouteItem(r,'completed')).join("") || renderEmptyDashList("Nessun giro completato oggi.", "completed");


    const vehBox=document.getElementById("dashVehicleStatus");
    if(vehBox){
      vehBox.innerHTML=vehicles.slice(0,4).map(v=>{
        const inUse=(v.stato||"Disponibile")==="In uso";
        const label=v.stato||(inUse?"In uso":"Disponibile");
        return `<tr>
          <td data-label="Mezzo">${esc(v.nome||"Mezzo")}</td>
          <td data-label="Targa">${esc(v.targa||"—")}</td>
          <td data-label="Stato"><span class="gf-badge" data-status="${inUse?"info":"success"}">${esc(label)}</span></td>
        </tr>`;
      }).join("")||`<tr><td colspan="3">${renderEmptyDashList("Nessun mezzo registrato.")}</td></tr>`;
    }
    const driverBox=document.getElementById("dashDriverStatus");
    if(driverBox){
      driverBox.innerHTML=drivers.slice(0,4).map(d=>{
        const busy=(d.stato||"Disponibile")==="In servizio";
        const name=`${d.nome||""} ${d.cognome||""}`.trim()||"Autista";
        const initials=name.split(/\s+/).slice(0,2).map(s=>s.charAt(0).toUpperCase()).join("");
        return `<tr>
          <td data-label="Autista"><span class="gf-cluster"><span class="gf-avatar" aria-hidden="true">${esc(initials)}</span><span>${esc(name)}</span></span></td>
          <td data-label="Patente">${esc(d.patente||"n.d.")}</td>
          <td data-label="Stato"><span class="gf-badge" data-status="${busy?"warning":"success"}">${esc(d.stato||(busy?"In servizio":"Disponibile"))}</span></td>
        </tr>`;
      }).join("")||`<tr><td colspan="3">${renderEmptyDashList("Nessun autista registrato.")}</td></tr>`;
    }
    const title=document.getElementById("workspacePageTitle");
    const subtitle=document.getElementById("workspacePageSubtitle");
    if(!dash.classList.contains("hidden")){
      if(title)title.textContent=dashboardGreetingTitle();
      if(subtitle){
        const day=new Intl.DateTimeFormat("it-IT",{weekday:"long",day:"numeric",month:"long"}).format(new Date());
        subtitle.textContent=`${day.charAt(0).toUpperCase()+day.slice(1)}: lo stato delle consegne e delle risorse di oggi`;
      }
    }

  }catch(e){
    if(request !== loadDashboardHome.request) return;
    console.warn(e);
    window.GFDashboardMobile?.loadError();

  }
}

const ROUTE_STATUS_TONE = {bozza:"neutral", programmato:"warning", in_corso:"info", da_completare:"warning", completato:"success", annullato:"danger"};
function routeStatusBadge(status, label){
  const s = status || "programmato";
  const text = label || ({bozza:"Bozza", programmato:"Programmato", in_corso:"In corso", da_completare:"Da completare", completato:"Completato", annullato:"Annullato"}[s] || "Programmato");
  return `<span class="gf-badge" data-status="${ROUTE_STATUS_TONE[s] || "neutral"}">${esc(text)}</span>`;
}



function deliveryStatusPill(status){
  const s = status || "in_attesa";
  const label = {in_attesa:"Da fare", completata:"Completata", mancata:"Mancata"}[s] || "Da fare";
  const tone = {completata:"success", mancata:"danger"}[s] || "neutral";
  return `<span class="gf-badge" data-status="${tone}">${esc(label)}</span>`;
}

function signatureDateLabel(value){
  if(!value) return '';
  try{
    const d = new Date(value);
    if(Number.isNaN(d.getTime())) return value;
    return d.toLocaleString('it-IT', {day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit'});
  }catch(e){ return value; }
}
function deliverySignatureAction(d, driverName=''){
  return d ? podEvidenceButtons(d, `/api/deliveries/${Number(d.id)}/evidence`) : '';
}





let dashboardInProgressSelectedId = null;











let dashboardChatRouteId = null;
async function loadDashboardRouteChat(routeId, markRead=true){
  dashboardChatRouteId = routeId;
  const box = document.getElementById("dashAdminChatMessages");
  const status = document.getElementById("dashChatStatus");
  if(!box) return;
  try{
    const data = await api(`/api/driver/admin/chat/${routeId}?since_id=0&mark_read=${markRead ? 'true' : 'false'}`);
    const msgs = data.messages || [];
    if(status) status.textContent = data.unread ? `${data.unread} nuovi messaggi dall'autista` : "Messaggi collegati a questo giro";
    box.innerHTML = msgs.length ? msgs.map(m=>{
      const mine = m.sender_type === 'admin';
      const when = m.created_at ? new Date(m.created_at).toLocaleString('it-IT', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'}) : '';
      return `<div class="gf-message"${mine?' data-from="me"':''}><span class="gf-message__bubble">${esc(m.message||'')}</span><small>${esc(m.sender_name|| (mine?'Admin':'Autista'))} · ${esc(when)}</small></div>`;
    }).join("") : `<div class="gf-empty"><p>Nessun messaggio per questo giro.</p></div>`;
    box.scrollTop = box.scrollHeight;
    if(markRead) await loadDashboardHome();
  }catch(e){
    box.innerHTML = `<div class="gf-alert" data-status="danger">Errore chat: ${esc(e.message)}</div>`;
  }
}
async function sendDashboardRouteChat(routeId){
  const input = document.getElementById("dashAdminChatInput");
  const msg = (input?.value || "").trim();
  if(!msg){ alert("Scrivi un messaggio prima di inviare."); return; }
  try{
    await api(`/api/driver/admin/chat/${routeId}`, {method:"POST", body:JSON.stringify({message:msg, sender_name:"Responsabile"})});
    input.value = "";
    await loadDashboardRouteChat(routeId, true);
    toast("Messaggio inviato all'autista.");
  }catch(e){ alert(e.message); }
}







function depositActionIcon(kind){
  const path=kind==='edit'?'<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14Z"/>':'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>';
  return `<svg class="gf-icon" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}
function depositStatus(id,message,error=false){
  const node=document.getElementById(id);if(!node)return;
  node.textContent=message;node.classList.toggle('hidden',!message);node.dataset.status=error?'danger':'info';
}
function renderDepositSummary(){
  const write=(id,value)=>{const node=document.getElementById(id);if(node)node.textContent=value;};
  const count=depositsCache.length;
  const defaultDeposit=depositsCache.find(x=>x.predefinito);
  write('depositTotal',count);write('depositTotalCaption',count===1?'deposito configurato':'depositi configurati');
  write('depositDefaultName',defaultDeposit?.nome||'Nessun deposito selezionato');
  write('depositDefaultAddress',defaultDeposit?.indirizzo||'Imposta un deposito come predefinito per i nuovi giri');
  const dates=depositsCache.map(x=>x.updated_at).filter(Boolean).map(value=>new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?value:value+'Z')).filter(date=>!Number.isNaN(date.getTime()));
  const latest=dates.length?new Date(Math.max(...dates.map(date=>date.getTime()))):null;
  write('depositLastUpdate',latest?latest.toLocaleDateString('it-IT',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Rome'}):'—');
  write('depositLastUpdateTime',latest?'ore '+latest.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Rome'}):'Data non disponibile');
}
let depositDirectoryView='list';
try{
  const savedView=window.localStorage?.getItem('gfDepositView');
  if(savedView==='grid'||savedView==='list')depositDirectoryView=savedView;
}catch(_error){}

function depositDefaultBadgeMarkup(x){
  return `<span class="gf-badge" data-status="${x.predefinito?'success':'neutral'}">${x.predefinito?'Sì':'No'}</span>`;
}
function depositEditActionMarkup(x){
  return `<div class="gf-cluster"><button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="editDeposit(${Number(x.id)})" aria-label="Modifica ${esc(x.nome)}">${depositActionIcon('edit')}Modifica</button></div>`;
}
function renderDepositDirectory(){
  const q=(document.getElementById('depositSearch')?.value||'').trim().toLocaleLowerCase('it');
  const sort=document.getElementById('depositSort')?.value||'name';
  const rows=(depositsCache||[]).filter(x=>!q||[x.nome,x.indirizzo].some(v=>String(v||'').toLocaleLowerCase('it').includes(q))).slice().sort((a,b)=>{
    const names=String(a.nome||'').localeCompare(String(b.nome||''),'it',{sensitivity:'base'});
    if(sort==='name_desc') return -names;
    if(sort==='default') return Number(!!b.predefinito)-Number(!!a.predefinito)||names;
    return names;
  });
  const body=document.getElementById('depositsBody');
  const cards=document.getElementById('depositCards');
  const tableWrap=document.getElementById('depositTableWrap');
  if(body){
    body.innerHTML=rows.map(x=>`<tr><td data-label="Nome"><strong>${esc(x.nome)}</strong></td><td data-label="Indirizzo">${esc(x.indirizzo)}</td><td data-label="Predefinito">${depositDefaultBadgeMarkup(x)}</td><td data-label="Azioni">${depositEditActionMarkup(x)}</td></tr>`).join('')||'<tr><td colspan="4"><div class="gf-empty"><p>Nessun deposito configurato. Usa “Nuovo deposito” per aggiungere il primo.</p></div></td></tr>';
  }
  if(cards){
    cards.innerHTML=rows.map(x=>`<article class="gf-card gf-stack"><div class="gf-cluster" data-justify="between"><span class="gf-avatar" aria-hidden="true"><svg class="gf-icon" viewBox="0 0 24 24"><path d="m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8"/></svg></span>${depositDefaultBadgeMarkup(x)}</div><h3 class="gf-subtitle">${esc(x.nome)}</h3><dl class="gf-details"><div class="gf-details__item"><dt>Indirizzo</dt><dd>${esc(x.indirizzo)}</dd></div></dl>${depositEditActionMarkup(x)}</article>`).join('')||'<div class="gf-empty"><p>Nessun deposito configurato. Usa “Nuovo deposito” per aggiungere il primo.</p></div>';
  }
  tableWrap?.classList.toggle('hidden',depositDirectoryView!=='list');
  cards?.classList.toggle('hidden',depositDirectoryView!=='grid');
  document.getElementById('depositListView')?.setAttribute('aria-pressed',String(depositDirectoryView==='list'));
  document.getElementById('depositGridView')?.setAttribute('aria-pressed',String(depositDirectoryView==='grid'));
}
function setDepositView(view){
  depositDirectoryView=view==='grid'?'grid':'list';
  try{window.localStorage?.setItem('gfDepositView',depositDirectoryView);}catch(_error){}
  renderDepositDirectory();
}

let depositLoadRequest=0;
async function loadDeposits(){
  const request=++depositLoadRequest;
  try{
    const rows=await api('/api/deposits');
    if(request!==depositLoadRequest)return;
    depositsCache=rows;
    const sel=document.getElementById('routeDeposit');
    renderDepositDirectory();
    if(sel){
      const selected=sel.value;
      sel.innerHTML=rows.map(x=>`<option value="${Number(x.id)}">${esc(x.nome)} - ${esc(x.indirizzo)}</option>`).join('');
      if(rows.some(x=>String(x.id)===selected))sel.value=selected;
    }
    renderDepositSummary();depositStatus('depositListStatus','');
  }catch(error){
    if(request!==depositLoadRequest)return;
    depositStatus('depositListStatus','Impossibile caricare i depositi. Riapri la sezione per riprovare.',true);
    throw error;
  }
}
function openDepositModal(){
  resetDepositForm();
  document.getElementById('depositOverlay')?.classList.remove('hidden');
  document.getElementById('depNome')?.focus();
}
function closeDepositModal(e){
  if(e && e.target && e.currentTarget && e.target!==e.currentTarget)return;
  document.getElementById('depositOverlay')?.classList.add('hidden');
}
function editDeposit(id){
  if(document.getElementById('saveDepositBtn')?.disabled)return;
  const x=depositsCache.find(d=>d.id===id);if(!x)return;
  resetDepositForm();
  set('depId',x.id);set('depNome',x.nome);set('depIndirizzo',x.indirizzo);
  document.getElementById('depDefault').checked=!!x.predefinito;
  document.getElementById('depositFormTitle').textContent='Modifica deposito';
  document.getElementById('depositFormSubtitle').textContent='Aggiorna i dati del deposito selezionato.';
  document.getElementById('depositDeleteSection')?.classList.remove('hidden');
  depositStatus('depositFormStatus','');
  document.getElementById('depositOverlay')?.classList.remove('hidden');
  document.getElementById('depNome')?.focus();
}
function resetDepositForm(){
  set('depId','');set('depNome','');set('depIndirizzo','');
  const defaultCheckbox=document.getElementById('depDefault');if(defaultCheckbox)defaultCheckbox.checked=false;
  const title=document.getElementById('depositFormTitle');if(title)title.textContent='Nuovo deposito';
  const subtitle=document.getElementById('depositFormSubtitle');if(subtitle)subtitle.textContent='Il punto da cui partono e rientrano i tuoi giri.';
  document.getElementById('depositDeleteSection')?.classList.add('hidden');
  depositStatus('depositFormStatus','');
}
async function saveDeposit(){
  const button=document.getElementById('saveDepositBtn');if(!button||button.disabled)return;
  const form=document.getElementById('depositForm');if(!form)return;
  set('depNome',val('depNome').trim());set('depIndirizzo',val('depIndirizzo').trim());
  if(!form.reportValidity())return;
  const id=val('depId'),existing=depositsCache.find(x=>String(x.id)===id);
  const payload={nome:val('depNome'),indirizzo:val('depIndirizzo'),predefinito:!!document.getElementById('depDefault')?.checked,note:existing?.note??null};
  const fields=Array.from(form.querySelectorAll('input,textarea,button'));
  fields.forEach(el=>el.disabled=true);
  const saveLabel=button.querySelector('span');if(saveLabel)saveLabel.textContent='Salvataggio...';
  depositStatus('depositFormStatus','');
  try{
    await api(id?`/api/deposits/${id}`:'/api/deposits',{method:id?'PUT':'POST',body:JSON.stringify(payload)});
    try{await loadDeposits();}catch(error){
      depositStatus('depositFormStatus','Deposito salvato. Riapri la sezione per aggiornare l’elenco.',true);
      return;
    }
    closeDepositModal();
    resetDepositForm();
    if(typeof toast==='function')toast(id?'Deposito aggiornato.':'Deposito creato.');
  }catch(error){
    depositStatus('depositFormStatus',error.message||'Impossibile salvare il deposito. Riprova.',true);
  }finally{
    fields.forEach(el=>el.disabled=false);
    if(saveLabel)saveLabel.textContent='Salva deposito';
  }
}
async function deleteDeposit(id){
  if(document.getElementById('saveDepositBtn')?.disabled)return;
  const deposit=depositsCache.find(x=>String(x.id)===String(id));
  const name=deposit?.nome||'questo deposito';
  if(!confirm(`Sei sicuro di voler eliminare "${name}"?\n\nQuesta operazione è irreversibile.`))return;
  const button=document.getElementById('deleteDepositBtn');
  const original=button?.textContent||'Elimina deposito';
  if(button){button.disabled=true;button.textContent='Eliminazione...';}
  try{
    await api(`/api/deposits/${id}`,{method:'DELETE'});
    closeDepositModal();
    resetDepositForm();
    await loadDeposits();
    if(typeof toast==='function')toast('Deposito eliminato.');
  }catch(error){
    depositStatus('depositFormStatus',error.message||'Impossibile eliminare il deposito. Riprova.',true);
  }finally{
    if(button){button.disabled=false;button.textContent=original;}
  }
}
function deleteDepositFromModal(){
  const id=val('depId');if(!id)return;
  return deleteDeposit(id);
}

const GF_FUEL_LABELS_V895={gasolio:"Gasolio",benzina:"Benzina",gpl:"GPL",metano:"Metano",elettrico:"Elettrico",ibrido_benzina:"Ibrido benzina",ibrido_diesel:"Ibrido diesel",ibrido_plugin_benzina:"Ibrido plug-in benzina",ibrido_plugin_diesel:"Ibrido plug-in diesel"};
function fuelBaseTypeV895(type){if(["ibrido_benzina","ibrido_plugin_benzina"].includes(type))return "benzina";if(["ibrido_diesel","ibrido_plugin_diesel"].includes(type))return "gasolio";return type;}
function energyConsumptionLabelV895(v){const t=v.alimentazione||"gasolio", p=Number(v.consumo_primario_100km??v.consumo_l_100km??0), e=Number(v.consumo_kwh_100km||0);if(t==="elettrico")return `${gfDecimal(e)} kWh/100 km`;if(t==="metano")return `${gfDecimal(p)} kg/100 km`;if(t.startsWith("ibrido_plugin"))return `${gfDecimal(p)} L + ${gfDecimal(e)} kWh/100 km`;return `${gfDecimal(p)} L/100 km`;}
function updateVehicleEnergyFieldsV895(){const t=val("vFuelType")||"gasolio";const p=document.getElementById("vPrimaryConsumptionWrap"),e=document.getElementById("vElectricConsumptionWrap"),l=document.getElementById("vPrimaryConsumptionLabel");if(p)p.classList.toggle("hidden",t==="elettrico");if(e)e.classList.toggle("hidden",!(t==="elettrico"||t.startsWith("ibrido_plugin")));if(l)l.textContent=t==="metano"?"Consumo kg/100 km":"Consumo L/100 km";updateVehicleBonusHint();}
let gfFuelPricesV895=null;
async function loadAutomaticFuelPricesV895(){try{gfFuelPricesV895=await api("/api/vehicles/fuel-prices/current");}catch(e){gfFuelPricesV895={};}return gfFuelPricesV895;}
async function updateRouteEnergyPricingV895(){
  const v=vehiclesCache.find(x=>String(x.id)===String(val("routeVehicle")));
  const box=document.getElementById("routeEnergyPriceBoxV895"),
        title=document.getElementById("routeEnergyPriceTitleV895"),
        info=document.getElementById("routeEnergyVehicleInfo"),
        auto=document.querySelector('input[name="energyPriceMode"][value="automatic"]'),
        manual=document.querySelector('input[name="energyPriceMode"][value="manual"]'),
        primaryWrap=document.getElementById("primaryEnergyPriceWrap"),
        electricWrap=document.getElementById("electricEnergyPriceWrap"),
        label=document.getElementById("primaryEnergyPriceLabel"),
        note=document.getElementById("automaticFuelPriceInfo"),
        priceInput=document.getElementById("fuelPrice");

  // Con più mezzi il costo si imposta in ogni card ("Costo carburante"), non qui.
  if(!v || globalThis.GFFleetPlanning?.active()){
    box?.classList.add("hidden");
    if(info) info.textContent="";
    primaryWrap?.classList.remove("hidden");
    electricWrap?.classList.add("hidden");
    if(title) title.textContent="Costo del giro";
    if(label) label.textContent="Prezzo carburante €/L";
    if(auto){ auto.disabled=false; auto.closest("label")?.classList.remove("muted"); }
    if(note) note.textContent="";
    updateRoutePlanningGateV68();
    updateDashboardStats();
    return;
  }

  box?.classList.remove("hidden");
  const t=v.alimentazione||"gasolio", base=fuelBaseTypeV895(t), electric=t==="elettrico", plugin=t.startsWith("ibrido_plugin");
  if(title) title.textContent=electric?"Costo energia del giro":plugin?"Costo carburante ed energia del giro":"Costo carburante del giro";
  if(info) info.textContent=`${GF_FUEL_LABELS_V895[t]||t} · ${energyConsumptionLabelV895(v)}`;
  primaryWrap?.classList.toggle("hidden",electric);
  electricWrap?.classList.toggle("hidden",!(electric||plugin));
  if(label) label.textContent=t==="metano"?"Prezzo metano €/kg":"Prezzo carburante €/L";

  if(auto){
    auto.disabled=electric;
    auto.closest("label")?.classList.toggle("muted",electric);
  }
  if(electric){
    if(manual) manual.checked=true;
    if(auto) auto.checked=false;
  }

  const mode=document.querySelector('input[name="energyPriceMode"]:checked')?.value||"manual";
  if(mode==="automatic"&&!electric){
    const prices=gfFuelPricesV895||await loadAutomaticFuelPricesV895();
    const row=prices?.[base];
    if(row?.price){
      set("fuelPrice",row.price);
      if(priceInput) priceInput.readOnly=true;
      if(note) note.textContent=`Automatico · ${row.source} · ${row.reference_date}${row.stale?" · ultimo dato disponibile":""}`;
    }else{
      if(priceInput) priceInput.readOnly=false;
      if(note) note.textContent="Prezzo automatico non disponibile: inserisci un valore manuale.";
    }
  }else{
    if(priceInput) priceInput.readOnly=false;
    if(note) note.textContent=electric?"Mezzo elettrico: inserisci la tariffa energia aziendale in €/kWh.":plugin?"Ibrido plug-in: imposta carburante ed energia elettrica per questo giro.":"Prezzo inserito manualmente per questo giro.";
  }
  updateRoutePlanningGateV68();
  updateDashboardStats();
}
function updateVehicleBonusHint(){
  const id=val("vId");
  const editingVehicle=id?vehiclesCache.find(v=>String(v.id)===String(id))||{id}:null;
  window.GiroFacileElectricVehicles?.renderHint(document.getElementById("vehicleElectricBonusHint"),vehicleUsageCache,val("vFuelType")||"gasolio",editingVehicle);
}
function renderVehicleUsage(usage){
  vehicleUsageCache=usage;
  if(typeof renderFleetPlanNotice==='function') renderFleetPlanNotice(usage);
  const host=document.getElementById("vehicleUsageSummary");
  if(host)host.innerHTML=window.GiroFacileElectricVehicles?.summaryHtml(vehicleUsageCache)||"";
  updateVehicleBonusHint();
}
async function loadVehicleUsage(){
  let usage=null;
  try{usage=await api("/api/vehicles/usage");}catch(e){ console.warn('GiroFacile: operazione non completata', e); }
  renderVehicleUsage(usage);
  return usage;
}
async function loadVehicles(initialData){
  try{
    vehiclesCache = await (initialData ?? api("/api/vehicles"));
    renderFleetDirectory();
    renderResourceSelects();
    await loadVehicleUsage();
    const state=document.getElementById('fleetLoadStatus');
    if(state){state.textContent='';state.classList.add('hidden');}
  }catch(error){
    const state=document.getElementById('fleetLoadStatus');
    if(state){state.textContent='Impossibile aggiornare i mezzi. Riapri la sezione per riprovare.';state.classList.remove('hidden');}
    throw error;
  }
}
const VEHICLE_LOOKUP_FIELDS_V8966=["vMarca","vModello","vAnnoImmatricolazione","vCarrozzeria","vCilindrata","vPotenzaKw","vClasseEuro","vFuelType"];
function clearVehicleLookupHighlightsV8966(){
  VEHICLE_LOOKUP_FIELDS_V8966.forEach(id=>document.getElementById(id)?.classList.remove("vehicle-field-from-lookup-v8966","vehicle-field-missing-v8966"));
  document.getElementById("vehiclePlateVerifiedBadgeV8966")?.classList.add("hidden");
}
function markVehicleLookupResultV8966(data){
  const mapping={vMarca:data.marca,vModello:(data.modello||data.descrizione),vAnnoImmatricolazione:data.anno_immatricolazione,vCarrozzeria:data.carrozzeria,vCilindrata:data.cilindrata_cc,vPotenzaKw:data.potenza_kw,vClasseEuro:data.classe_euro,vFuelType:data.alimentazione};
  Object.entries(mapping).forEach(([id,value])=>{
    const el=document.getElementById(id); if(!el)return;
    el.classList.remove("vehicle-field-from-lookup-v8966","vehicle-field-missing-v8966");
    el.classList.add(value!==null && value!==undefined && String(value).trim()!=="" ? "vehicle-field-from-lookup-v8966" : "vehicle-field-missing-v8966");
  });
  const badge=document.getElementById("vehiclePlateVerifiedBadgeV8966");
  if(badge){
    const provider=String(data.provider||"").toUpperCase();
    badge.textContent=provider ? `✓ Dati verificati · ${provider}` : "✓ Dati verificati da targa";
    badge.classList.toggle("hidden",!!data.manual_required);
  }
}
function normalizeVehiclePlateInputV896(){
  const el=document.getElementById("vTarga");
  if(!el) return;
  el.value=(el.value||"").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,10);
  if(el.dataset.lookupPlate !== el.value){
    el.dataset.lookupProvider=""; el.dataset.lookupAt=""; el.dataset.lookupToken="";
  }
  const state=document.getElementById("vehiclePlateLookupStateV896");
  if(state){delete state.dataset.status;state.textContent="Inserisci la targa per compilare automaticamente i dati disponibili.";}
  clearVehicleLookupHighlightsV8966();
}
function setVehiclePlateLookupStateV896(message,type=""){
  const el=document.getElementById("vehiclePlateLookupStateV896");
  if(!el)return; el.textContent=message; if(type)el.dataset.status=type; else delete el.dataset.status;
}
async function lookupVehiclePlateV896(){
  normalizeVehiclePlateInputV896();
  const plate=val("vTarga");
  const vehicleId=val("vId");
  if(!plate){setVehiclePlateLookupStateV896("Inserisci prima la targa.","error");return;}
  const btn=document.getElementById("vehiclePlateLookupBtnV896");
  if(btn){btn.disabled=true;btn.textContent="Ricerca in corso...";}
  setVehiclePlateLookupStateV896("Ricerca dati veicolo in corso...");
  try{
    const data=await api(`/api/vehicles/lookup-plate/${encodeURIComponent(plate)}`);
    if(val("vTarga") !== plate || val("vId") !== vehicleId) return;
    set("vTarga",data.targa||plate);
    const lookupField=document.getElementById("vTarga");
    if(lookupField){
      lookupField.dataset.lookupPlate=data.targa||plate;
      lookupField.dataset.lookupAt=data.manual_required?"":(data.lookup_at||"");
      lookupField.dataset.lookupToken=data.manual_required?"":(data.lookup_token||"");
    }
    set("vMarca",data.marca||""); set("vModello",data.modello||data.descrizione||"");
    set("vAnnoImmatricolazione",data.anno_immatricolazione||""); set("vCarrozzeria",data.carrozzeria||"");
    set("vCilindrata",data.cilindrata_cc||""); set("vPotenzaKw",data.potenza_kw||""); set("vClasseEuro",data.classe_euro||"");
    if(data.alimentazione){set("vFuelType",data.alimentazione);updateVehicleEnergyFieldsV895();}
    markVehicleLookupResultV8966(data);
    if(!val("vNome")){
      const generated=[data.marca,data.modello].filter(Boolean).join(" ").trim() || data.descrizione || plate;
      set("vNome",generated);
    }
    if(data.manual_required){
      setVehiclePlateLookupStateV896(data.message||"Targa validata. Completa manualmente i dati del mezzo.","info");
      const plateEl=document.getElementById("vTarga"); if(plateEl) plateEl.dataset.lookupProvider="";
      document.getElementById("vehiclePlateVerifiedBadgeV8966")?.classList.add("hidden");
      document.getElementById("vMarca")?.focus();
      toast("Targa validata. Completa i dati del mezzo.");
    }else{
      const provider=(data.provider||"servizio targa").toUpperCase();
      setVehiclePlateLookupStateV896(data.message||`Dati recuperati correttamente · Fonte ${provider}`,"ok");
      document.getElementById("vTarga")?.dataset && (document.getElementById("vTarga").dataset.lookupProvider=data.provider||"");
      toast("Dati veicolo recuperati dalla targa.");
    }
  }catch(e){
    setVehiclePlateLookupStateV896(e.message||"Impossibile recuperare i dati della targa.","error");
  }finally{
    if(btn){btn.disabled=false;btn.textContent="Recupera dati veicolo";}
  }
}
function editVehicle(id){
  const x = vehiclesCache.find(v=>v.id===id); if(!x) return;
  set("vId",x.id); set("vNome",x.nome); set("vTarga",x.targa); set("vMarca",x.marca||""); set("vModello",x.modello||""); set("vAnnoImmatricolazione",x.anno_immatricolazione||""); set("vCarrozzeria",x.carrozzeria||""); set("vCilindrata",x.cilindrata_cc||""); set("vPotenzaKw",x.potenza_kw||""); set("vClasseEuro",x.classe_euro||""); set("vTollClass",x.toll_class||"B"); set("vFuelType",x.alimentazione||"gasolio"); set("vConsumo",x.consumo_primario_100km ?? x.consumo_l_100km ?? 0); set("vConsumoKwh",x.consumo_kwh_100km||0); set("vKg",x.capacita_kg); set("vColli",x.capacita_colli); updateVehicleEnergyFieldsV895();
  const t=document.getElementById("vTarga"); if(t){t.dataset.lookupProvider=x.lookup_provider||"";t.dataset.lookupPlate=x.targa||"";t.dataset.lookupAt="";t.dataset.lookupToken="";}
  setVehiclePlateLookupStateV896(x.lookup_provider?`Dati targa già acquisiti · Fonte ${String(x.lookup_provider).toUpperCase()}`:"Puoi aggiornare i dati del mezzo effettuando una nuova ricerca targa.",x.lookup_provider?"ok":"");
  clearVehicleLookupHighlightsV8966(); if(x.lookup_provider) markVehicleLookupResultV8966({...x,provider:x.lookup_provider});
  set("vSponda",x.ha_sponda?"true":"false"); set("vPhotoUrl", x.photo_url || ""); clearFileInput("vPhotoFile"); setVehiclePhotoPreview();
  if(typeof openVehicleDrawer==='function') openVehicleDrawer(true);
}
function resetVehicleForm(){ clearVehicleLookupHighlightsV8966(); ["vId","vNome","vTarga","vMarca","vModello","vAnnoImmatricolazione","vCarrozzeria","vCilindrata","vPotenzaKw","vClasseEuro","vPhotoUrl"].forEach(id=>set(id,"")); const t=document.getElementById("vTarga"); if(t){t.dataset.lookupProvider="";t.dataset.lookupPlate="";t.dataset.lookupAt="";t.dataset.lookupToken="";} setVehiclePlateLookupStateV896("Inserisci la targa per compilare automaticamente i dati disponibili."); set("vTollClass","B"); set("vFuelType","gasolio"); set("vConsumo",8.5); set("vConsumoKwh",0); updateVehicleEnergyFieldsV895(); set("vKg",1000); set("vColli",100); set("vSponda","false"); set("false"); clearFileInput("vPhotoFile"); setVehiclePhotoPreview(); }
async function saveVehicle(){
  if(globalThis.GFFormTabs && !GFFormTabs.check(document.getElementById('vehicleDrawer'))) return;
  return withButtonLoading("saveVehicleBtn", "Salvataggio...", async()=>{
    normalizeVehiclePlateInputV896();
    const plateEl=document.getElementById("vTarga");
    const payload = {nome:val("vNome"), targa:val("vTarga"), toll_class:val("vTollClass")||"B", marca:val("vMarca")||null, modello:val("vModello")||null, anno_immatricolazione:val("vAnnoImmatricolazione")?parseInt(val("vAnnoImmatricolazione")):null, cilindrata_cc:val("vCilindrata")?parseInt(val("vCilindrata")):null, potenza_kw:val("vPotenzaKw")?parseFloat(val("vPotenzaKw")):null, classe_euro:val("vClasseEuro")||null, carrozzeria:val("vCarrozzeria")||null, lookup_provider:plateEl?.dataset?.lookupProvider||null, lookup_at:plateEl?.dataset?.lookupAt||null, lookup_token:plateEl?.dataset?.lookupToken||null, alimentazione:val("vFuelType")||"gasolio", consumo_primario_100km:parseFloat(val("vConsumo")||0), consumo_kwh_100km:parseFloat(val("vConsumoKwh")||0), consumo_l_100km:parseFloat(val("vConsumo")||0), capacita_kg:parseFloat(val("vKg")||1000), capacita_colli:parseInt(val("vColli")||100), ha_sponda:boolVal("vSponda"), photo_url:val("vPhotoUrl") || null};
    if(!payload.nome){ document.getElementById("vNome")?.reportValidity(); return; }
    const id = val("vId");
    await api(id?`/api/vehicles/${id}`:"/api/vehicles", {method:id?"PUT":"POST", body:JSON.stringify(payload)});
    resetVehicleForm();
    if(typeof closeVehicleDrawer==='function') closeVehicleDrawer(true);
    await loadVehicles();
    await loadDashboardHome?.();
    toast(id ? "Mezzo aggiornato." : "Mezzo creato.");
  });
}
async function deleteVehicle(id){ if(confirm("Eliminare mezzo?")){ try{await api(`/api/vehicles/${id}`, {method:"DELETE"});await loadVehicles();}catch(e){alert(e.message);} } }

async function loadDrivers(initialData){
  try{
    driversCache = await (initialData ?? api("/api/drivers"));
    document.getElementById('driverDirectoryError')?.classList.add('hidden');
  }catch(e){
    const status=document.getElementById('driverDirectoryError');
    if(status){status.textContent='Impossibile aggiornare gli autisti. Riapri la sezione per riprovare.';status.classList.remove('hidden');}
    return;
  }
  renderResourceSelects();
  renderDrivers();
}
function driverFullName(d){ return `${d.nome||""} ${d.cognome||""}`.replace(/\s+/g," ").trim() || "Autista"; }
function driverInitials(d){ return driverFullName(d).split(" ").map(x=>x[0]).join("").slice(0,2).toUpperCase() || "A"; }
function updateDriverPreview(){
  const d = {nome:val("drNome"), cognome:val("drCognome"), patente:val("drPatente")};
  const photo = val("drPhotoUrl");
  const av = document.getElementById("driverAvatarPreview"); if(av) av.innerHTML = photo ? `<img src="${photo}" alt="Foto autista">` : driverInitials(d);
  const nm = document.getElementById("driverPreviewName"); if(nm) nm.textContent = driverFullName(d)==="Autista" ? "Nuovo autista" : driverFullName(d);
  const info = document.getElementById("driverPreviewInfo"); if(info) info.textContent = d.patente ? `Patente ${d.patente}` : "Patente e contatti operativi";
}
function renderDrivers(){
  renderDriverDirectory();
}
function resetDriverForm(){
  globalThis.GFDriverSchedules?.driver({});
  ["drId","drNome","drCognome","drTelefono","drEmail","drPatente","drScadenzaPatente","drNote","drPhotoUrl"].forEach(id=>set(id,""));
  clearFileInput("drPhotoFile"); updateDriverPreview();
  const title = document.getElementById("driverModalTitle"); if(title) title.textContent = "Nuovo autista";
}
function openDriverModal(){
  const overlay = document.getElementById("driverFormOverlay");
  if(overlay) overlay.classList.remove("hidden");
  setTimeout(()=>document.getElementById("drNome")?.focus(), 60);
}
function closeDriverModal(ev){
  if(ev && ev.target && ev.target.id !== "driverFormOverlay") return;
  const overlay = document.getElementById("driverFormOverlay");
  if(overlay) overlay.classList.add("hidden");
}
async function openNewDriverModal(){
  // Limite del piano controllato prima di aprire, non dopo aver compilato tutto.
  try{
    const drivers = (await api('/api/billing/my-plan'))?.usage?.resources?.drivers;
    if(drivers && drivers.limit != null && drivers.remaining <= 0){
      toast(`Hai raggiunto il limite di ${drivers.limit} autisti del tuo piano. Passa a un piano superiore per aggiungerne altri.`);
      return;
    }
  }catch(e){}
  resetDriverForm();
  openDriverModal();
}
function editDriver(id){
  const d = driversCache.find(x=>x.id===id); if(!d) return;
  globalThis.GFDriverSchedules?.driver(d.work_schedule);
  set("drId", d.id); set("drNome", d.nome); set("drCognome", d.cognome); set("drTelefono", d.telefono); set("drEmail", d.email);
  set("drPatente", d.patente); set("drScadenzaPatente", d.scadenza_patente); set("drNote", d.note); set("drPhotoUrl", d.photo_url || ""); clearFileInput("drPhotoFile"); updateDriverPreview();
  const title = document.getElementById("driverModalTitle"); if(title) title.textContent = "Modifica autista";
  openDriverModal();
}
async function saveDriver(){
  if(globalThis.GFFormTabs && !GFFormTabs.check(document.getElementById('driverFormOverlay'))) return;
  return withButtonLoading("saveDriverBtn", "Salvataggio...", async()=>{
    const payload = {work_schedule:GFDriverSchedules.read("driverWorkSchedule"),nome:val("drNome"), cognome:val("drCognome"), telefono:val("drTelefono"), email:val("drEmail"), patente:val("drPatente"), scadenza_patente:val("drScadenzaPatente")||null, cqc:false, scadenza_cqc:null, adr:false, note:val("drNote"), photo_url:val("drPhotoUrl") || null};
    if(!payload.nome){ document.getElementById("drNome")?.reportValidity(); return; }
    const scheduleError=GFDriverSchedules.error(payload.work_schedule);if(scheduleError){alert(scheduleError);return;}
    const id = val("drId");
    const r = await api(id?`/api/drivers/${id}`:"/api/drivers", {method:id?"PUT":"POST", body:JSON.stringify(payload)});
    closeDriverModal();
    resetDriverForm();
    await loadDrivers();
    await loadDashboardHome?.();
    if(r.invite_email_sent){
      toast(id ? "Autista salvato e invito inviato" : "Autista creato e invito inviato");
    }else if(r.invite_setup_url){
      await navigator.clipboard?.writeText(r.invite_setup_url || "").catch(()=>{});
      alert((r.invite_message || "Email invito non inviata.") + "\n\nLink di primo accesso copiato negli appunti se consentito:\n" + r.invite_setup_url);
    }else{
      toast(id ? "Autista aggiornato." : "Autista creato.");
    }
  });
}
async function inviteDriver(id){
  try{
    const r = await api(`/api/drivers/${id}/invite`, {method:"POST", body:"{}"});
    if(r.email_sent) toast("Invito autista inviato via email");
    else {
      await navigator.clipboard?.writeText(r.setup_url || "").catch(()=>{});
      alert("SMTP non configurato o invio non riuscito. Link di invito copiato negli appunti se consentito:\n" + (r.setup_url || ""));
    }
    await loadDrivers();
  }catch(e){ alert(e.message); }
}

async function deleteDriver(id){
  if(confirm("Eliminare questo autista? I giri già salvati resteranno nello storico ma verranno scollegati dall'autista.")){
    await api(`/api/drivers/${id}`, {method:"DELETE"});
    await loadDrivers(); toast("Autista eliminato");
  }
}



function agentDisplayName(a){
  if(!a) return "Cliente interno";
  return a.full_name || `${a.nome||""} ${a.cognome||""}`.trim() || "Agente";
}

function renderAgentOptions(){
  const selects = [document.getElementById("cAgent"), document.getElementById("customerFilterAgent")].filter(Boolean);
  selects.forEach(sel=>{
    const current = sel.value || "";
    const isFilter = sel.id === "customerFilterAgent";
    sel.innerHTML = isFilter
      ? `<option value="">Agente tutti</option><option value="interno">Cliente interno</option>`
      : `<option value="">Cliente interno</option>`;
    agentsCache.forEach(a=>{
      if(!a.attivo && !isFilter) return;
      sel.innerHTML += `<option value="${a.id}">${esc(agentDisplayName(a))}${a.zona?` · ${esc(a.zona)}`:""}</option>`;
    });
    if(current) sel.value = current;
  });
}

let agentDirectoryView='table';
try{
  const saved=window.localStorage?.getItem('gfAgentView');
  if(saved==='table'||saved==='cards') agentDirectoryView=saved;
}catch(_error){}

function agentDirectoryRows(){
  const q=(document.getElementById("agentSearch")?.value||"").trim().toLocaleLowerCase("it");
  const status=document.getElementById("agentStatusFilter")?.value||"";
  const sort=document.getElementById("agentSort")?.value||"name";
  return (agentsCache||[]).filter(a=>{
    const matchText=!q||[a.codice_agente,agentDisplayName(a),a.nome,a.cognome,a.telefono,a.email,a.zona,a.note].some(v=>String(v||"").toLocaleLowerCase("it").includes(q));
    const matchStatus=!status||(status==="attivi"?!!a.attivo:!a.attivo);
    return matchText&&matchStatus;
  }).slice().sort((a,b)=>{
    const names=agentDisplayName(a).localeCompare(agentDisplayName(b),"it",{sensitivity:"base"});
    if(sort==="name_desc") return -names;
    if(sort==="clients") return Number(b.clienti_assegnati||0)-Number(a.clienti_assegnati||0)||names;
    if(sort==="zone") return String(a.zona||"").localeCompare(String(b.zona||""),"it",{sensitivity:"base"})||names;
    return names;
  });
}
function agentStatusMarkup(a){
  return `<span class="gf-badge" data-status="${a.attivo?"success":"neutral"}">${a.attivo?"Attivo":"Non attivo"}</span>`;
}
// Foto o iniziali dentro il componente avatar del sistema.
function gfAvatarMarkup(photo, fallback="👤"){
  return `<span class="gf-avatar" aria-hidden="true">${photo ? `<img src="${photo}" alt="">` : esc(fallback)}</span>`;
}
function agentActionsMarkup(a){
  const id=Number(a.id);
  return `<div class="gf-cluster"><button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="editAgent(${id})">Modifica</button>${a.email?`<button type="button" class="gf-button" data-variant="ghost" data-size="sm" onclick="inviteAgent(${id})">${a.account_attivo?"Reinvita":"Invita"}</button>`:""}<button type="button" class="gf-button" data-variant="danger" data-size="sm" onclick="deleteAgent(${id})">Elimina</button></div>`;
}
function setAgentView(view){
  agentDirectoryView=view==="cards"?"cards":"table";
  try{window.localStorage?.setItem("gfAgentView",agentDirectoryView);}catch(_error){}
  renderAgentDirectory();
}
function renderAgentDirectory(){
  const rows=agentDirectoryRows();
  const write=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value;};
  write("agentMetricTotal",(agentsCache||[]).length);
  write("agentMetricActive",(agentsCache||[]).filter(a=>a.attivo).length);
  write("agentMetricClients",(agentsCache||[]).reduce((sum,a)=>sum+Number(a.clienti_assegnati||0),0));

  const body=document.getElementById("agentsBody");
  if(body){
    body.innerHTML=rows.length?rows.map(a=>`<tr>
      <td data-label="Codice">${esc(a.codice_agente||"—")}</td>
      <td data-label="Agente"><div class="gf-cluster">${gfAvatarMarkup(a.photo_url)}<div class="gf-list-item__main"><strong>${esc(agentDisplayName(a))}</strong>${a.note?`<small>${esc(a.note)}</small>`:""}</div></div></td>
      <td data-label="Contatti">${esc(a.telefono||"—")}<br><small class="gf-muted">${esc(a.email||"")}</small></td>
      <td data-label="Zona">${esc(a.zona||"—")}</td>
      <td data-label="Stato">${agentStatusMarkup(a)}</td>
      <td data-label="Clienti">${Number(a.clienti_assegnati||0)}</td>
      <td data-label="Azioni">${agentActionsMarkup(a)}</td>
    </tr>`).join(""):`<tr><td colspan="7"><div class="gf-empty"><p>Nessun agente trovato.</p></div></td></tr>`;
  }
  const cards=document.getElementById("agentCards");
  if(cards){
    cards.innerHTML=rows.length?rows.map(a=>`<article class="gf-card gf-stack">
      <div class="gf-cluster" data-justify="between"><div class="gf-cluster">${gfAvatarMarkup(a.photo_url)}<div class="gf-list-item__main"><strong>${esc(agentDisplayName(a))}</strong><small>${esc(a.codice_agente||"Codice non indicato")}</small></div></div>${agentStatusMarkup(a)}</div>
      <dl class="gf-details"><div class="gf-details__item"><dt>Contatti</dt><dd>${esc(a.telefono||"—")}<br><small class="gf-muted">${esc(a.email||"")}</small></dd></div><div class="gf-details__item"><dt>Zona</dt><dd>${esc(a.zona||"—")}</dd></div><div class="gf-details__item"><dt>Clienti</dt><dd>${Number(a.clienti_assegnati||0)}</dd></div></dl>
      ${agentActionsMarkup(a)}
    </article>`).join(""):`<div class="gf-empty"><p>Nessun agente trovato.</p></div>`;
  }
  document.getElementById("agentTableWrap")?.classList.toggle("hidden",agentDirectoryView!=="table");
  cards?.classList.toggle("hidden",agentDirectoryView!=="cards");
  document.getElementById("agentListView")?.setAttribute("aria-pressed",String(agentDirectoryView==="table"));
  document.getElementById("agentGridView")?.setAttribute("aria-pressed",String(agentDirectoryView==="cards"));
}

async function loadAgents(){
  if(!agentsFeatureEnabled()){ agentsCache=[]; renderAgentOptions(); renderAgentDirectory(); return; }
  try{
    agentsCache=await api("/api/agents");
  }catch(e){
    agentsCache=[];
  }
  renderAgentOptions();
  renderAgentDirectory();
}

function editAgent(id){
  const a = agentsCache.find(x=>x.id===id); if(!a) return;
  set("agId", a.id);
  set("agCodice", a.codice_agente);
  set("agNome", a.nome);
  set("agCognome", a.cognome);
  set("agTelefono", a.telefono);
  set("agEmail", a.email);
  set("agZona", a.zona);
  set("agAttivo", a.attivo ? "true" : "false");
  set("agNote", a.note);
  set("agPhotoUrl", a.photo_url || ""); clearFileInput("agPhotoFile"); setImagePreview("agentPhotoPreview","agPhotoUrl","👤");
  const title=document.getElementById("agentModalTitle"); if(title) title.textContent="Modifica agente";
  openAgentModal();
}

function resetAgentForm(){
  ["agId","agCodice","agNome","agCognome","agTelefono","agEmail","agZona","agNote","agPhotoUrl"].forEach(id=>set(id,""));
  set("agAttivo","true"); clearFileInput("agPhotoFile"); setImagePreview("agentPhotoPreview","agPhotoUrl","👤");
  const title=document.getElementById("agentModalTitle"); if(title) title.textContent="Nuovo agente";
}
function openAgentModal(){
  document.getElementById("agentOverlay")?.classList.remove("hidden");
  setTimeout(()=>document.getElementById("agNome")?.focus(),60);
}
function closeAgentModal(event){
  if(event && event.target && event.currentTarget && event.target!==event.currentTarget) return;
  document.getElementById("agentOverlay")?.classList.add("hidden");
}
function openNewAgentModal(){
  if(showLockedOrProceed("agenti")) return;
  resetAgentForm();
  openAgentModal();
}

async function saveAgent(){
  if(globalThis.GFFormTabs && !GFFormTabs.check(document.getElementById('agentOverlay'))) return;
  if(showLockedOrProceed("agenti")) return;
  return withButtonLoading("saveAgentBtn", "Salvataggio...", async()=>{
    const payload = {
      codice_agente: val("agCodice") || null,
      nome: val("agNome") || "Agente",
      cognome: val("agCognome") || null,
      telefono: val("agTelefono") || null,
      email: val("agEmail") || null,
      zona: val("agZona") || null,
      attivo: boolVal("agAttivo"),
      note: val("agNote") || null,
      photo_url: val("agPhotoUrl") || null,
    };
    const id = val("agId");
    const res = await api(id ? `/api/agents/${id}` : "/api/agents", {method:id ? "PUT" : "POST", body:JSON.stringify(payload)});
    if(res.invite){
      if(res.invite.email_sent) toast("Invito agente inviato via email");
      else alert("SMTP non configurato o invio non riuscito. Link primo accesso agente:\n" + (res.invite.invite_setup_url || ""));
    }
    closeAgentModal();
    resetAgentForm();
    await loadAgents();
    await loadCustomers();
    await loadCustomerPicker();
    toast(id ? "Agente aggiornato." : "Agente creato.");
  });
}
async function inviteAgent(id){
  if(showLockedOrProceed("agenti")) return;
  try{
    const r = await api(`/api/agents/${id}/invite`, {method:"POST", body:"{}"});
    if(r.email_sent) toast("Invito agente inviato via email");
    else alert("SMTP non configurato o invio non riuscito. Link primo accesso agente:\n" + (r.invite_setup_url || ""));
    await loadAgents();
  }catch(e){ alert(e.message); }
}

async function deleteAgent(id){
  if(showLockedOrProceed("agenti")) return;
  if(!confirm("Eliminare agente? I clienti collegati diventeranno Cliente interno.")) return;
  await api(`/api/agents/${id}`, {method:"DELETE"});
  await loadAgents();
  await loadCustomers();
  await loadCustomerPicker();
}



function openCustomerModal(id=null){
  resetCustomerForm();
  const title = document.getElementById("customerModalTitle");
  // Scheda unica: per un cliente esistente il titolo è il suo nome e i campi sono già modificabili.
  const existing = id ? customersCache.find(x=>x.id===id) : null;
  if(title) title.textContent = existing?.nome || (id ? "Cliente" : "Nuovo cliente");
  const subtitle = document.getElementById("customerModalSubtitle");
  if(subtitle) subtitle.textContent = id ? "Controlla o cambia i dati, poi premi Salva." : "Inserisci dati, indirizzo, fasce orarie e specifiche operative del cliente.";
  document.getElementById("deleteCustomerBtn")?.classList.toggle("hidden", !id);
  document.getElementById("customerOverlay")?.classList.remove("hidden");
  ["cVia","cCivico","cCap","cComune","cProvincia"].forEach(fieldId=>{
    const el = document.getElementById(fieldId);
    if(el && el.dataset.geoClearReady !== "true"){
      el.dataset.geoClearReady = "true";
      el.addEventListener("input", ()=>{ syncCustomerModalAddress(); clearCustomerModalGeocode(); });
    }
  });
  syncCustomerModalAddress();
  if(id) editCustomer(id, true);
  const overlay = document.getElementById("customerOverlay");
  if(overlay && overlay.dataset.dirtyReady !== "true"){
    overlay.dataset.dirtyReady = "true";
    overlay.addEventListener("input", syncCustomerModalDirty);
    overlay.addEventListener("change", syncCustomerModalDirty);
  }
  // Cliente esistente: «Annulla» e «Salva cliente» compaiono solo dopo una modifica. Nuovo cliente: sempre.
  customerModalSnapshot = id ? customerModalValues() : null;
  syncCustomerModalDirty();
}
let customerModalSnapshot = null;
function customerModalValues(){
  return [...document.querySelectorAll("#customerOverlay .gf-modal__body input:not([type=hidden]), #customerOverlay .gf-modal__body select, #customerOverlay .gf-modal__body textarea")]
    .map(field=>field.id + "=" + field.value).join("|");
}
function syncCustomerModalDirty(){
  const actions = document.getElementById("customerEditActions");
  if(actions) actions.classList.toggle("hidden", customerModalSnapshot !== null && customerModalValues() === customerModalSnapshot);
}
// Annulla: per un cliente esistente rimette i dati salvati e nasconde i pulsanti; per uno nuovo chiude.
function cancelCustomerModalChanges(){
  const id = Number(document.getElementById("cId")?.value || 0);
  if(!id || customerModalSnapshot === null){ closeCustomerModal(); return; }
  editCustomer(id, true);
  syncCustomerModalAddress();
  customerModalSnapshot = customerModalValues();
  syncCustomerModalDirty();
}
function closeCustomerModal(e){
  if(e && e.target && e.currentTarget && e.target !== e.currentTarget) return;
  document.getElementById("customerOverlay")?.classList.add("hidden");
}
function openCustomerImportModal(){
  // Ogni apertura riparte pulita: nessun file, nessun esito precedente.
  const input = document.getElementById("importFile");
  if(input) input.value = "";
  customerImportFileChosen();
  customerImportResult("", "");
  const close = document.getElementById("customerImportClose");
  if(close) close.textContent = "Annulla";
  document.getElementById("customerImportOverlay")?.classList.remove("hidden");
}
// Nome del file scelto, sotto «Scegli file».
function customerImportFileChosen(){
  const file = document.getElementById("importFile")?.files?.[0];
  const label = document.getElementById("importFileName");
  if(label) label.textContent = file ? `File scelto: ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)` : "Nessun file scelto.";
  if(file) customerImportResult("", "");
}
function customerImportResult(text, status){
  const box = document.getElementById("customerImportResult");
  if(!box) return;
  box.className = text ? "gf-alert" : "";
  if(text) box.dataset.status = status; else delete box.dataset.status;
  box.textContent = text || "";
}
function closeCustomerImportModal(e){
  if(e && e.target && e.currentTarget && e.target !== e.currentTarget) return;
  document.getElementById("customerImportOverlay")?.classList.add("hidden");
}
function toggleCustomerFilters(){
  const hidden = document.getElementById("customerAdvancedFilters")?.classList.toggle("hidden");
  document.getElementById("customerFilterToggle")?.setAttribute("aria-expanded", String(!hidden));
}
function clearCustomerFilters(){
  ["customerFilterComune","customerFilterProvincia","customerFilterAgent","customerFilterZtl","customerFilterSponda"].forEach(id=>set(id,""));
  filterCustomerList();
}

function setCustomerAddressStatus(text, status="muted"){
  const box = document.getElementById("customerAddressVerifyStatus");
  if(!box) return;
  box.textContent = text || "";
  // L'indirizzo si verifica da solo: si mostra solo quando c'è qualcosa da correggere.
  box.hidden = !["warn","error"].includes(status);
  box.className = "gf-alert";
  box.dataset.status = {ok:"success", warn:"warning", error:"danger", loading:"info"}[status] || "neutral";
}

// Indirizzo a campi separati: «via civico» nel campo indirizzo, CAP e comune a parte; sotto,
// l'indirizzo esatto che arriva a Google.
function gfSplitStreet(line){
  const text = String(line || "").trim();
  const match = text.match(/^(.*?\D)[\s,]+(\d+\s*[a-zA-Z]?(?:\s*\/\s*\w+)?)$/);
  return match ? [match[1].replace(/[\s,]+$/,""), match[2]] : [text, ""];
}
function gfExactAddress(street, number, cap, city, province){
  return [[street, number].filter(Boolean).join(" "), [cap, city, String(province || "").toUpperCase()].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}
function syncCustomerModalAddress(){
  set("cIndirizzo", [val("cVia"), val("cCivico")].filter(Boolean).join(" "));
  const hint = document.getElementById("cAddressExact");
  const line = gfExactAddress(val("cVia"), val("cCivico"), val("cCap"), val("cComune"), val("cProvincia"));
  if(hint) hint.innerHTML = line ? `Verifichiamo esattamente: <strong>${esc(line)}</strong>` : "Indica via, civico, CAP e comune: li verifichiamo così come li scrivi.";
}
function fillCustomerModalAddress(c){
  const [street, number] = gfSplitStreet(c.indirizzo);
  set("cVia", street); set("cCivico", number); set("cCap", c.cap || "");
  syncCustomerModalAddress();
}

// Indirizzo non confermato da Google che l'utente ha deciso di salvare comunque (secondo «Salva»).
let customerUnverifiedConfirmed = "";
function customerAddressKey(p){
  return [p.indirizzo, p.cap, p.comune, p.provincia].map(v=>String(v || "").trim().toLowerCase()).join("|");
}
function clearCustomerModalGeocode(){
  ["cLat","cLon","cGeoStatus","cGeoProvider","cGeoConfidence","cGooglePlaceId","cGeocodedAddress"].forEach(id=>set(id,""));
  customerUnverifiedConfirmed = "";
  setCustomerAddressStatus("Indirizzo modificato: lo verifichiamo con Google quando salvi.", "muted");
}

function applyCustomerModalGeocode(data){
  const suggested = data?.suggested || {};
  const result = data?.result || {};
  set("cLat", suggested.lat ?? "");
  set("cLon", suggested.lon ?? "");
  set("cGeoStatus", suggested.stato_geocodifica || result.status || "non_trovato");
  set("cGeoProvider", suggested.fonte_geocodifica || result.source || "google");
  set("cGeoConfidence", suggested.affidabilita_geocodifica ?? result.confidence ?? "");
  set("cGooglePlaceId", suggested.google_place_id || result.place_id || "");
  set("cGeocodedAddress", suggested.indirizzo || result.formatted || "");

  const status = suggested.stato_geocodifica || result.status || "non_trovato";
  if(status === "verificato") setCustomerAddressStatus(`Indirizzo verificato con Google: ${suggested.indirizzo || result.formatted || ""}`, "ok");
  else if(status === "da_verificare") setCustomerAddressStatus("Google ha trovato un indirizzo simile: controllalo prima di salvare.", "warn");
  else setCustomerAddressStatus("Google non ha trovato un indirizzo valido.", "error");
}

function customerPayloadFromModal(){
  return {
    ...(agentsFeatureEnabled() ? {agent_id: val("cAgent") ? parseInt(val("cAgent")) : null} : {}),
    codice_cliente: val("cCodice"),
    nome: val("cNome"),
    indirizzo: [val("cVia"), val("cCivico")].filter(Boolean).join(" "),
    cap: val("cCap") || null,
    comune: val("cComune"),
    provincia: val("cProvincia").toUpperCase() || null,
    telefono: val("cTelefono"),
    email: val("cEmail"),
    scarico_mattina_da: val("cMattinaDa") || null,
    scarico_mattina_a: val("cMattinaA") || null,
    scarico_pomeriggio_da: val("cPomeriggioDa") || null,
    scarico_pomeriggio_a: val("cPomeriggioA") || null,
    tempo_scarico_min: parseInt(val("cScarico") || 10),
    ztl: boolVal("cZtl"),
    sponda: boolVal("cSponda"),
    note: val("cNote"),
    lat: val("cLat") ? parseFloat(val("cLat")) : null,
    lon: val("cLon") ? parseFloat(val("cLon")) : null,
    indirizzo_geocodificato: val("cGeocodedAddress") || null,
    stato_geocodifica: val("cGeoStatus") || "da_verificare",
    affidabilita_geocodifica: val("cGeoConfidence") ? parseFloat(val("cGeoConfidence")) : null,
    fonte_geocodifica: val("cGeoProvider") || null,
    google_place_id: val("cGooglePlaceId") || null,
  };
}

async function loadCustomers(){
  return refreshCustomerDirectory();
}
function editCustomer(id, fromModal=false){
  const c = customersCache.find(x=>x.id===id); if(!c) return;
  set("cId",c.id); set("cCodice",c.codice_cliente); set("cNome",c.nome); set("cIndirizzo",c.indirizzo); fillCustomerModalAddress(c); set("cComune",c.comune); set("cProvincia",c.provincia); set("cTelefono",c.telefono); set("cEmail",c.email); set("cAgent", c.agent_id || "");
  set("cMattinaDa",c.scarico_mattina_da); set("cMattinaA",c.scarico_mattina_a); set("cPomeriggioDa",c.scarico_pomeriggio_da); set("cPomeriggioA",c.scarico_pomeriggio_a);
  set("cScarico",c.tempo_scarico_min); set("cZtl",c.ztl_manual?"true":"false"); set("cSponda",c.sponda?"true":"false"); set("cNote",c.note);
  set("cLat", c.lat ?? ""); set("cLon", c.lon ?? ""); set("cGeoStatus", c.stato_geocodifica || "da_verificare"); set("cGeoProvider", c.fonte_geocodifica || "");
  set("cGeoConfidence", c.affidabilita_geocodifica ?? ""); set("cGooglePlaceId", c.google_place_id || ""); set("cGeocodedAddress", c.indirizzo_geocodificato || "");
  if(c.stato_geocodifica === "verificato") setCustomerAddressStatus("", "ok");
  else if(c.stato_geocodifica === "non_trovato") setCustomerAddressStatus("Indirizzo non trovato da Google: correggilo e salva, lo verifichiamo di nuovo.", "error");
  else setCustomerAddressStatus("Indirizzo da verificare: lo verifichiamo con Google quando salvi.", "warn");
  customerUnverifiedConfirmed = "";
  if(!fromModal) document.getElementById("customerOverlay")?.classList.remove("hidden");
}
function resetCustomerForm(){
  ["cId","cCodice","cNome","cIndirizzo","cVia","cCivico","cCap","cComune","cProvincia","cTelefono","cEmail","cAgent","cMattinaDa","cMattinaA","cPomeriggioDa","cPomeriggioA","cNote","cLat","cLon","cGeoStatus","cGeoProvider","cGeoConfidence","cGooglePlaceId","cGeocodedAddress"].forEach(id=>set(id,""));
  set("cScarico",10); set("cZtl","false"); set("cSponda","false");
  document.getElementById("deleteCustomerBtn")?.classList.add("hidden");
  customerUnverifiedConfirmed = "";
  setCustomerAddressStatus("L’indirizzo viene verificato con Google quando salvi.", "muted");
}
// Al salvataggio l'indirizzo si verifica da solo. Se Google non lo conferma il pannello resta aperto
// con il motivo; premendo di nuovo «Salva» con lo stesso indirizzo il cliente si salva «da verificare».
async function saveCustomer(){
  // Scheda unica senza schede: ogni campo obbligatorio vuoto diventa rosso («Campo obbligatorio»).
  const missing = [...(document.getElementById('customerOverlay')?.querySelectorAll('input[required],select[required]')||[])].filter(control=>!control.checkValidity());
  if(missing.length){ missing[0].focus(); return; }
  return withButtonLoading("saveCustomerBtn", "Salvataggio...", async()=>{
    let payload = customerPayloadFromModal();
    if(!payload.nome){ alert("Inserisci il nome del cliente"); return; }
    if(!payload.indirizzo){ alert("Inserisci l'indirizzo del cliente"); return; }
    const key = customerAddressKey(payload);
    const verified = () => payload.lat && payload.lon && payload.stato_geocodifica === "verificato";
    if(!verified() && customerUnverifiedConfirmed !== key){
      if(!/^\d{5}$/.test(payload.cap || "") || !payload.comune){
        setCustomerAddressStatus("Completa via, civico, CAP (5 cifre) e comune: servono per verificare l’indirizzo.", "error");
        return;
      }
      let unavailable = false;
      try{
        setCustomerAddressStatus("Verifica dell’indirizzo con Google in corso…", "loading");
        applyCustomerModalGeocode(await api("/api/customers/verify-address-preview", {method:"POST", body:JSON.stringify(payload)}));
        payload = customerPayloadFromModal();
      }catch(e){ unavailable = true; }
      if(!verified()){
        const similar = val("cGeocodedAddress");
        const reason = unavailable ? "Verifica con Google non disponibile in questo momento."
          : payload.stato_geocodifica === "da_verificare" ? `Google ha trovato solo un indirizzo simile${similar ? `: ${similar}` : ""}. Controlla via, civico, CAP e comune.`
          : "Indirizzo inesistente o non trovato da Google. Controlla via, civico, CAP e comune.";
        customerUnverifiedConfirmed = key;
        setCustomerAddressStatus(`${reason} Se è giusto così, premi di nuovo «Salva cliente»: resterà da verificare e non potrà entrare nei giri.`,
          unavailable || payload.stato_geocodifica === "da_verificare" ? "warn" : "error");
        return;
      }
    }
    const id = val("cId");
    await api(id?`/api/customers/${id}`:"/api/customers", {method:id?"PUT":"POST", body:JSON.stringify(payload)});
    closeCustomerModal();
    resetCustomerForm();
    await loadCustomers();
    await loadCustomerPicker();
    toast(`${id ? "Cliente aggiornato" : "Cliente creato"}${verified() ? "." : ": indirizzo da verificare."}`);
  });
}
async function deleteCustomerFromModal(){
  const id = val("cId");
  if(!id) return;
  const customer = customersCache.find(x=>String(x.id)===String(id));
  const name = customer?.nome || val("cNome") || "questo cliente";
  const confirmed = confirm(`Sei sicuro di voler eliminare "${name}"?\n\nQuesta operazione è irreversibile.`);
  if(!confirmed) return;
  return withButtonLoading("deleteCustomerBtn", "Eliminazione...", async()=>{
    await api(`/api/customers/${id}`, {method:"DELETE"});
    customerDirectory?.selected?.delete?.(Number(id));
    closeCustomerModal();
    resetCustomerForm();
    await loadCustomers();
    await loadCustomerPicker();
    toast("Cliente eliminato.");
  });
}

async function verifyCustomerAddress(id){
  try{
    toast("Verifica indirizzo in corso...");
    const r = await api(`/api/customers/${id}/verify-address`, {method:"POST", body:"{}"});
    const status = r.result?.status || "non_trovato";
    toast(status === "verificato" ? "Indirizzo verificato." : status === "da_verificare" ? "Indirizzo trovato ma da verificare." : "Indirizzo non trovato.");
    await loadCustomers();
    await loadCustomerPicker();
  }catch(e){ alert(e.message); }
}

async function verifyPendingAddresses(){
  const box = document.getElementById("addressValidationSummary");
  if(box) box.innerHTML = "Verifica in corso. Attendi senza chiudere la pagina...";
  try{
    const r = await api("/api/customers/verify-pending?limit=100", {method:"POST", body:"{}"});
    if(box) box.innerHTML = `<strong>Controllati ${r.processed}</strong> · Verificati ${r.verificato} · Da verificare ${r.da_verificare} · Non trovati ${r.non_trovato}`;
    await loadCustomers();
    await loadCustomerPicker();
  }catch(e){
    if(box) box.textContent = e.message;
    alert(e.message);
  }
}

async function importCustomers(){
  const input = document.getElementById("importFile");
  const file = input?.files?.[0];
  if(!file){ customerImportResult("Scegli prima il file con i clienti.", "danger"); return; }
  return withButtonLoading("customerImportBtn", "Importazione…", async()=>{
    const fd = new FormData(); fd.append("file", file);
    let res;
    try{ res = await fetch("/api/customers/import", {method:"POST", body:fd}); }
    catch(e){ customerImportResult("Connessione non riuscita: riprova tra poco.", "danger"); return; }
    if(!res.ok){
      // Il server spiega cosa correggere (es. «Riga 5: tempo_scarico_min non è un numero valido»).
      const err = await res.json().catch(()=>({}));
      customerImportResult(typeof err.detail === "string" ? err.detail : "Importazione non riuscita: controlla il file e riprova.", "danger");
      return;
    }
    const j = await res.json();
    if(!j.created && !j.updated){
      customerImportResult("Nessun cliente importato: ogni riga deve avere almeno il nome e l'indirizzo compilati.", "danger");
      return;
    }
    const parts = [gfCount(j.created, "cliente aggiunto", "clienti aggiunti")];
    if(j.updated) parts.push(gfCount(j.updated, "cliente aggiornato", "clienti aggiornati"));
    customerImportResult(`Importazione completata: ${parts.join(", ")}.`, "success");
    if(input) input.value = "";
    const label = document.getElementById("importFileName");
    if(label) label.textContent = `Importato: ${file.name}. Puoi chiudere la finestra o scegliere un altro file.`;
    const close = document.getElementById("customerImportClose");
    if(close) close.textContent = "Chiudi";
    // L'elenco dei clienti si aggiorna in sottofondo: l'esito resta visibile e il pulsante torna subito usabile.
    Promise.resolve(loadCustomers()).then(()=>loadCustomerPicker()).catch(()=>{});
  });
}

function customerIsPlannable(c){
  return !!c && c.stato_geocodifica === 'verificato' &&
    typeof c.lat === 'number' && Number.isFinite(c.lat) && c.lat >= -90 && c.lat <= 90 &&
    typeof c.lon === 'number' && Number.isFinite(c.lon) && c.lon >= -180 && c.lon <= 180;
}
function requirePlannableCustomer(c){
  if(customerIsPlannable(c)) return true;
  alert("L'indirizzo del cliente deve essere verificato prima di poterlo inserire in un giro.");
  return false;
}

let planningPickerCustomers=new Map();
async function loadCustomerPicker(){
  // La finestra «Aggiungi clienti» ha filtri e caricamento propri (planning-pickers.js).
  const box = document.getElementById('customerPickerList');
  if(!box) return;
  const params = new URLSearchParams({
    q: document.getElementById("pickQ")?.value || "",
    comune: document.getElementById("pickComune")?.value || "",
    provincia: document.getElementById("pickProvincia")?.value || "",
    ztl: document.getElementById("pickZtl")?.value || "",
    sponda: document.getElementById("pickSponda")?.value || "",
    limit: "50", planning_only: "true"
  });
  const request=(loadCustomerPicker.request||0)+1;
  loadCustomerPicker.request=request;
  box.textContent='Caricamento clienti…';
  let rows;
  try{rows=await api("/api/customers?"+params.toString());}
  catch(error){if(request===loadCustomerPicker.request)box.textContent=error.message||'Impossibile caricare i clienti. Riprova.';return;}
  if(request!==loadCustomerPicker.request)return;
  planningPickerCustomers=new Map(rows.map(c=>[c.id,c]));
  box.innerHTML = rows.filter(customerIsPlannable).map(c=>{
    const already = deliveries.some(d=>String(d.customer_id||"")===String(c.id));
    return `<div class="gf-list-item" data-already-added="${already}">
      <span class="gf-list-item__main"><strong>${esc(c.codice_cliente||"")} ${esc(c.nome)}</strong><br><small class="gf-muted">${esc(c.indirizzo)} · ${esc(c.comune||"")} ${esc(c.provincia||"")} · ${agentsFeatureEnabled() ? esc(c.agent_name||"Cliente interno") + " · " : ""}${fascia(c)}</small></span>
      <button type="button" class="gf-button" data-variant="${already ? 'secondary' : 'primary'}" data-size="sm" onclick="quickAddCustomerToDelivery(${c.id})">${already ? 'Aggiunto' : '+ Aggiungi'}</button>
    </div>`;
  }).join("") || `<div class="gf-empty"><p>Nessun cliente trovato con questi filtri</p></div>`;
}

function deliveryFromCustomer(c){
  return {
    customer_id:c.id || null,
    codice_cliente:c.codice_cliente || "",
    cliente_nome:c.nome || "",
    indirizzo:c.indirizzo || "",
    peso_kg:0,
    colli:0,
    scarico_mattina_da:c.scarico_mattina_da || null,
    scarico_mattina_a:c.scarico_mattina_a || null,
    scarico_pomeriggio_da:c.scarico_pomeriggio_da || null,
    scarico_pomeriggio_a:c.scarico_pomeriggio_a || null,
    tempo_scarico_min:parseInt(c.tempo_scarico_min || 10),
    ztl:!!c.ztl,
    pedestrian_area:!!c.pedestrian_area,
    sponda:!!c.sponda,
    note:c.note || "",
    lat:c.lat ?? null,
    lon:c.lon ?? null,
    stato_geocodifica:c.stato_geocodifica || "da_verificare",
    indirizzo_geocodificato:c.indirizzo_geocodificato || null
  };
}

function addDeliveryObject(payload, message="Consegna aggiunta. Premi Calcola percorso quando hai terminato le modifiche."){
  if(!payload || !payload.cliente_nome || !payload.indirizzo){
    alert("Cliente o indirizzo non valido");
    return;
  }
  deliveries.push(payload);
  renderDeliveries();
  loadCustomerPicker();
  toast(message);
  markRouteNeedsRecalculation("Le consegne sono state modificate. Premi Calcola percorso per aggiornare il risultato.");
}

function quickAddCustomerToDelivery(id){
  const c = planningPickerCustomers.get(id)||customersCache.find(x=>x.id===id);
  if(c){ if(requirePlannableCustomer(c)) addDeliveryObject(deliveryFromCustomer(c)); return; }
  api("/api/customers?limit=500&planning_only=true").then(rows=>{
    const found = rows.find(x=>x.id===id);
    if(found && requirePlannableCustomer(found)){ addDeliveryObject(deliveryFromCustomer(found)); }
  });
}

/* Compatibilità: la vecchia ricerca manuale non è più visibile, ma resta utilizzabile se il campo esiste in vecchie viste. */
async function searchCustomersForDelivery(){
  const q = val("customerSearch"), box = document.getElementById("customerSuggestions");
  if(!box) return;
  if(q.length < 2){ box.innerHTML=""; return; }
  const rows = await api("/api/customers?planning_only=true&q="+encodeURIComponent(q));
  box.innerHTML = "";
  rows.filter(customerIsPlannable).slice(0,10).forEach(c=>{
    const div = document.createElement("div");
    div.className = "suggestion";
    div.innerHTML = `<b>${esc(c.codice_cliente||"")}</b> ${esc(c.nome)}<br><small>${esc(c.indirizzo)} - ${fascia(c)}</small>`;
    div.onclick = () => selectCustomer(c);
    box.appendChild(div);
  });
}

function selectCustomer(c){
  if(!requirePlannableCustomer(c)) return;
  selectedCustomer = c;
  const sug = document.getElementById("customerSuggestions");
  if(sug) sug.innerHTML = "";
  set("customerSearch", `${c.codice_cliente || ""} ${c.nome}`);
  set("dCliente", c.nome); set("dIndirizzo", c.indirizzo);
  const addr = document.getElementById("dIndirizzo");
  if(addr) markAddressVerified(addr, true);
  set("dMattinaDa", c.scarico_mattina_da); set("dMattinaA", c.scarico_mattina_a); set("dPomeriggioDa", c.scarico_pomeriggio_da); set("dPomeriggioA", c.scarico_pomeriggio_a);
  set("dScarico", c.tempo_scarico_min || 10); set("dZtl", c.ztl?"true":"false"); set("dSponda", c.sponda?"true":"false"); set("dNote", c.note);
}

function markRouteNeedsRecalculation(message="Le consegne sono state modificate. Premi Calcola percorso per aggiornare il risultato."){
  globalThis.GFOrderPlanning?.changed();
  if(!lastRouteResult) return;
  lastRouteResult = null;
  lastMapsUrl = "";
  const box = document.getElementById("routePreviewResult");
  if(box){
    box.innerHTML = `<div class="gf-alert" data-status="warning" role="status"><div class="gf-alert__body gf-stack">
      <strong class="gf-alert__title">Anteprima da aggiornare</strong>
      <p class="gf-alert__text">${esc(message)}</p>
      <div class="gf-cluster"><button type="button" class="gf-button" data-variant="secondary" onclick="showTab('giro')">Torna alla pianificazione</button></div>
    </div></div>`;
  }
}

function deliveryPayloadFromForm(){
  if(selectedCustomer && !requirePlannableCustomer(selectedCustomer)) return null;
  const cliente = val("dCliente"), indirizzo = val("dIndirizzo");
  if(!cliente || !indirizzo){ alert("Inserisci cliente e indirizzo"); return null; }
  return {customer_id:selectedCustomer?.id || null, cliente_nome:cliente, indirizzo, peso_kg:parseFloat(val("dPeso")||0), colli:parseInt(val("dColli")||0),
    scarico_mattina_da:val("dMattinaDa")||null, scarico_mattina_a:val("dMattinaA")||null, scarico_pomeriggio_da:val("dPomeriggioDa")||null, scarico_pomeriggio_a:val("dPomeriggioA")||null,
    tempo_scarico_min:parseInt(val("dScarico")||10), tempo_scarico_auto:false, ztl:boolVal("dZtl"), sponda:boolVal("dSponda"), note:val("dNote")};
}

function addDelivery(){
  const payload = deliveryPayloadFromForm();
  if(!payload) return;
  const wasEditing = editingDeliveryIndex !== null;
  if(wasEditing){
    deliveries[editingDeliveryIndex] = payload;
    toast("Consegna aggiornata. Premi Calcola percorso per aggiornare il giro.");
    cancelDeliveryEdit(false);
  }else{
    deliveries.push(payload);
    toast("Consegna aggiunta. Premi Calcola percorso quando hai terminato le modifiche.");
  }
  resetDeliveryForm();
  renderDeliveries();
  markRouteNeedsRecalculation(wasEditing ? "Una consegna è stata modificata. Premi Calcola percorso per aggiornare il risultato." : "È stata aggiunta una consegna. Premi Calcola percorso per aggiornare il risultato.");
}

function editDelivery(i){
  const row = document.querySelector(`[data-delivery-row="${i}"]`);
  if(row) row.scrollIntoView({behavior:"smooth", block:"center"});
  toast("Modifica la consegna direttamente dalla riga della tabella.");
}

function cancelDeliveryEdit(clear=true){
  editingDeliveryIndex = null;
  const title = document.getElementById("deliveryFormTitle");
  if(title) title.textContent = "Aggiungi consegna";
  const saveBtn = document.getElementById("saveDeliveryBtn");
  if(saveBtn) saveBtn.textContent = "+ Aggiungi consegna";
  const cancelBtn = document.getElementById("cancelEditDeliveryBtn");
  if(cancelBtn) cancelBtn.classList.add("hidden");
  if(clear) resetDeliveryForm();
}

function resetDeliveryForm(){
  selectedCustomer = null;
  ["customerSearch","dCliente","dIndirizzo","dMattinaDa","dMattinaA","dPomeriggioDa","dPomeriggioA","dPeso","dColli","dNote"].forEach(id=>set(id,""));
  set("dScarico",10); set("dZtl","false"); set("dSponda","false");
}

function updateDeliveryField(i, field, value){
  if(!deliveries[i]) return;
  if(field === "indirizzo" && deliveries[i].customer_id == null && value !== deliveries[i].indirizzo){
    deliveries[i].geocoding_token = null; deliveries[i].stato_geocodifica = "da_verificare";
    deliveries[i].lat = null; deliveries[i].lon = null; deliveries[i].indirizzo_geocodificato = null;
  }
  if(field === "tempo_scarico_min" || field === "colli"){
    deliveries[i][field] = parseInt(value || 0);
    // Tempo scritto a mano: non più stimato dai colli.
    if(field === "tempo_scarico_min") deliveries[i].tempo_scarico_auto = false;
  }else if(field === "peso_kg"){
    deliveries[i][field] = parseFloat(value || 0);
  }else if(field === "ztl" || field === "sponda"){
    deliveries[i][field] = value === "true";
  }else{
    deliveries[i][field] = value || null;
  }
  updateDashboardStats();
  markRouteNeedsRecalculation("Una consegna è stata modificata. Premi Calcola percorso per aggiornare il risultato.");
}

function renderDeliveryEmptyRow(){
  return `<tr><td colspan="10"><div class="gf-empty"><p>Nessuna consegna inserita. Seleziona i clienti dalla lista superiore e premi “+ Aggiungi”.</p></div></td></tr>`;
}

function deliveryGeoBadge(d){
  const geo = d.stato_geocodifica || (d.lat && d.lon ? "verificato" : "da_verificare");
  const label = {verificato:"Indirizzo verificato", da_verificare:"Da verificare", non_trovato:"Non trovato", manuale:"Manuale"}[geo] || "Da verificare";
  const tone = {verificato:"success", da_verificare:"warning", non_trovato:"danger", manuale:"info"}[geo] || "warning";
  return `<span class="gf-badge" data-status="${tone}">${esc(label)}</span>`;
}

function deliverySpecsSummary(d){
  const pieces = [];
  pieces.push(`${parseInt(d.tempo_scarico_min ?? 10)} min scarico`);
  if(d.ztl) pieces.push("ZTL");
  if(d.pedestrian_area) pieces.push("Area pedonale");
  if(d.sponda) pieces.push("Sponda");
  if(parseFloat(d.peso_kg)||0) pieces.push(`${gfDecimal(d.peso_kg)} kg`);
  if(parseInt(d.colli)||0) pieces.push(gfCount(parseInt(d.colli),"collo","colli"));
  return pieces.join(" · ");
}

// Il nome della fascia segue l'orario, non il campo in cui è salvata: 14:00–18:00 è «Pomeriggio».
function deliveryWindowName(from){ return parseInt(String(from), 10) < 12 ? 'Mattina' : 'Pomeriggio'; }
function deliveryWindowLabel(d){
  const morning = d.scarico_mattina_da && d.scarico_mattina_a ? `${deliveryWindowName(d.scarico_mattina_da)} ${esc(d.scarico_mattina_da)}–${esc(d.scarico_mattina_a)}` : "";
  const afternoon = d.scarico_pomeriggio_da && d.scarico_pomeriggio_a ? `${deliveryWindowName(d.scarico_pomeriggio_da)} ${esc(d.scarico_pomeriggio_da)}–${esc(d.scarico_pomeriggio_a)}` : "";
  return [morning, afternoon].filter(Boolean).join("<br>") || '<span class="gf-muted">—</span>';
}
function deliveryRequirementBadges(d){
  const badges = [];
  if(d.ztl) badges.push('<span class="gf-badge" data-kind="ztl" title="Attenzione: cliente in zona ZTL">ZTL</span>');
  if(d.pedestrian_area) badges.push('<span class="gf-badge" data-status="warning" title="Attenzione: cliente in area pedonale">Area pedonale</span>');
  if(d.sponda) badges.push('<span class="gf-badge" data-kind="tail-lift">Sponda</span>');
  return badges.join(" ") || '<span class="gf-muted">—</span>';
}
function renderDeliveries(){
  updateDashboardStats();
  updateAutoRouteName();
  renderPlanningCustomersMap();
  const body = document.getElementById("deliveryBody");
  if(!body) return;
  const counter = document.getElementById("deliveryTableCounter");
  const footer = document.getElementById("deliveryFooterCount");
  if(counter) counter.textContent = `${deliveries.length} ${deliveries.length===1 ? "fermata" : "fermate"}`;
  if(footer) footer.textContent = `${deliveries.length} ${deliveries.length===1 ? "consegna inserita" : "consegne inserite"}`;
  const ztlCredit = document.getElementById("ztlDataAttribution");
  if(ztlCredit) ztlCredit.hidden = !deliveries.some(d=>d.ztl||d.pedestrian_area);
  if(!deliveries.length){
    body.innerHTML = renderDeliveryEmptyRow();
    return;
  }
  body.innerHTML = deliveries.map((d,i)=>`
    <tr data-delivery-row="${i}" draggable="true" ondragstart="planningStopDragStart(event, ${i})" ondragend="planningStopDragEnd()" ondragover="event.preventDefault()" ondrop="planningStopDrop(event, ${i})">
      <td data-label="#"><span class="gf-badge" data-status="neutral">${i+1}</span></td>
      <td data-label="Cliente">
        <strong>${esc(d.cliente_nome)}</strong>${d.customer_id == null ? ' <span class="gf-badge" data-status="neutral">Occasionale</span>' : ''}${globalThis.GFOrderPlanning?.describe(d)||""}
        ${d.codice_cliente ? `<br><small class="gf-muted">Codice cliente: ${esc(d.codice_cliente)}</small>` : ""}
      </td>
      <td data-label="Indirizzo">
        ${esc(d.indirizzo||"")}
        ${d.indirizzo_geocodificato && d.indirizzo_geocodificato !== d.indirizzo ? `<br><small class="gf-muted">Verificato come: ${esc(d.indirizzo_geocodificato)}</small>` : ""}
        ${(d.stato_geocodifica || (d.lat != null && d.lon != null ? "verificato" : "da_verificare")) === "verificato" ? "" : `<br>${deliveryGeoBadge(d)}`}
      </td>
      <td data-label="Finestra di scarico">${deliveryWindowLabel(d)}</td>
      <td data-label="Scarico">${parseInt(d.tempo_scarico_min ?? 10)} min</td>
      <td data-label="Carico">${gfCount(parseInt(d.colli)||0,"collo","colli")}<br><small class="gf-muted">${gfDecimal(parseFloat(d.peso_kg)||0)} kg</small></td>
      <td data-label="Avvisi e requisiti">${deliveryRequirementBadges(d)}</td>
      <td data-label="Note">${d.note ? esc(d.note) : '<span class="gf-muted">—</span>'}</td>
      <td data-label="Specifiche">
        <button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="${d.customer_id == null ? 'openOccasionalStopModal' : 'openDeliveryDetailsModal'}(${i})">${d.customer_id == null ? 'Modifica' : 'Dettagli'}</button>
      </td>
      <td data-label="Azioni">
        <button type="button" class="gf-button" data-variant="danger" data-size="sm" onclick="removeDelivery(${i})">Elimina</button>
      </td>
    </tr>`).join("");
}

// Mappa "Dove sono i clienti": solo le posizioni delle consegne prima del calcolo (nessun percorso).
let planningCustomersMap = null, planningCustomersLayer = null, planningCustomersBounds = null;
const PLANNING_MAP_FIT = {padding:[24,24], maxZoom:15};
function planningKm(a, b){
  const rad = Math.PI / 180, dLat = (b[0]-a[0]) * rad, dLon = (b[1]-a[1]) * rad;
  const h = Math.sin(dLat/2)**2 + Math.cos(a[0]*rad) * Math.cos(b[0]*rad) * Math.sin(dLon/2)**2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// Clienti molto lontani dagli altri (di solito un indirizzo geolocalizzato male):
// restano sulla mappa ma non allargano l'inquadratura fino a renderla illeggibile.
function planningMapOutliers(points, center){
  if(points.length < 4) return new Set();
  const median = list => { const s = [...list].sort((a,b)=>a-b); return s[Math.floor(s.length/2)]; };
  const ref = center || [median(points.map(p=>p[0])), median(points.map(p=>p[1]))];
  const dist = points.map(p=>planningKm(ref, p));
  const limit = Math.max(40, median(dist) * 4);
  const far = new Set(dist.map((d,i)=>d > limit ? i : -1).filter(i=>i >= 0));
  return far.size <= points.length / 3 ? far : new Set();
}
async function renderPlanningCustomersMap(){
  const host = typeof document.getElementById === "function" ? document.getElementById("planningCustomersMap") : null;
  if(!host) return;
  const stops = deliveries.map((d,i)=>({d,i})).filter(({d})=>d.lat != null && d.lon != null);
  host.hidden = !stops.length;
  if(!stops.length){ planningCustomersBounds = null; return; }
  try{ await loadRoadMapLibrary(); }catch(e){ host.hidden = true; return; }
  // La mappa è un aiuto visivo: se la libreria non è completa non deve fermare la pianificazione.
  if(!["map","tileLayer","layerGroup","marker","divIcon","latLngBounds"].every(k=>typeof window.L?.[k] === "function")){ host.hidden = true; return; }
  try{
  if(!planningCustomersMap){
    planningCustomersMap = L.map(host, {scrollWheelZoom:false});
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom:18, attribution:"© OpenStreetMap"}).addTo(planningCustomersMap);
    planningCustomersLayer = L.layerGroup().addTo(planningCustomersMap);
    // La scheda può essere nascosta quando la mappa nasce: si riadatta appena diventa visibile.
    if(typeof ResizeObserver === "function") new ResizeObserver(()=>{
      if(!host.offsetWidth) return;
      planningCustomersMap.invalidateSize();
      if(planningCustomersBounds) planningCustomersMap.fitBounds(planningCustomersBounds, PLANNING_MAP_FIT);
    }).observe(host);
  }
  planningCustomersLayer.clearLayers();
  const depot = depositsCache.find(x=>String(x.id)===String(val("routeDeposit")));
  const depotPoint = depot && depot.lat != null && depot.lon != null ? [Number(depot.lat), Number(depot.lon)] : null;
  const far = planningMapOutliers(stops.map(({d})=>[Number(d.lat), Number(d.lon)]), depotPoint);
  const points = stops.map(({d,i})=>{
    const icon = L.divIcon({className:"", html:`<span class="gf-stop__number">${i+1}</span>`, iconSize:[28,28], iconAnchor:[14,14]});
    L.marker([d.lat, d.lon], {icon}).bindPopup(`<strong>${esc(d.cliente_nome||"Cliente")}</strong><br>${esc(d.indirizzo||"")}<br>${gfCount(parseInt(d.colli)||0,"collo","colli")}`).addTo(planningCustomersLayer);
    return [d.lat, d.lon];
  });
  const framed = points.filter((p,k)=>!far.has(k));
  if(depotPoint){
    L.marker(depotPoint, {icon:L.divIcon({className:"", html:'<span class="gf-badge" data-status="info">Deposito</span>', iconSize:null})}).addTo(planningCustomersLayer);
    framed.push(depotPoint);
  }
  const outliers = document.getElementById("planningCustomersMapOutliers");
  if(outliers){
    const names = [...far].map(k=>`${stops[k].i+1} · ${stops[k].d.cliente_nome || "Cliente"} (${stops[k].d.indirizzo || "indirizzo mancante"})`);
    outliers.hidden = !names.length;
    outliers.querySelector(".gf-alert__text").textContent = names.length
      ? `${names.length === 1 ? "Questo cliente è" : "Questi clienti sono"} molto lontano dalla zona del giro e ${names.length === 1 ? "resta" : "restano"} fuori dall'inquadratura: controlla l'indirizzo. ${names.join(" · ")}`
      : "";
  }
  planningCustomersBounds = L.latLngBounds(framed);
  if(host.offsetWidth){ planningCustomersMap.invalidateSize(); planningCustomersMap.fitBounds(planningCustomersBounds, PLANNING_MAP_FIT); }
  }catch(e){ host.hidden = true; console.warn("GiroFacile: mappa dei clienti non disponibile", e); }
}

function openDeliveryDetailsModal(i){
  const d = deliveries[i];
  if(!d) return;
  set("deliveryModalIndex", i);
  const setText = (id, value)=>{ const el=document.getElementById(id); if(el) el.textContent=value; };
  setText("deliveryModalCustomer", d.cliente_nome || "Cliente");
  setText("deliveryModalCode", d.codice_cliente ? `Codice cliente: ${d.codice_cliente}` : `Fermata #${i+1}`);
  setText("deliveryModalAddressText", d.indirizzo || "-");
  const geo = d.stato_geocodifica || (d.lat && d.lon ? "verificato" : "da_verificare");
  const geoLabel = {verificato:"Indirizzo verificato", da_verificare:"Indirizzo da verificare", non_trovato:"Indirizzo non trovato", manuale:"Indirizzo manuale"}[geo] || "Indirizzo da verificare";
  setText("deliveryModalGeoStatus", geoLabel);
  set("dmMattinaDa", d.scarico_mattina_da || "");
  set("dmMattinaA", d.scarico_mattina_a || "");
  set("dmPomeriggioDa", d.scarico_pomeriggio_da || "");
  set("dmPomeriggioA", d.scarico_pomeriggio_a || "");
  set("dmScarico", parseInt(d.tempo_scarico_min)||10);
  set("dmZtl", d.ztl ? "true" : "false");
  set("dmSponda", d.sponda ? "true" : "false");
  set("dmPeso", parseFloat(d.peso_kg)||0);
  set("dmColli", parseInt(d.colli)||0);
  set("dmNote", d.note || "");
  document.getElementById("deliveryDetailsOverlay")?.classList.remove("hidden");
}

function closeDeliveryDetailsModal(ev){
  if(ev && ev.target && ev.target.id !== "deliveryDetailsOverlay") return;
  document.getElementById("deliveryDetailsOverlay")?.classList.add("hidden");
}

function saveDeliveryDetailsModal(){
  const i = parseInt(val("deliveryModalIndex"));
  if(Number.isNaN(i) || !deliveries[i]) return;
  deliveries[i].scarico_mattina_da = val("dmMattinaDa") || null;
  deliveries[i].scarico_mattina_a = val("dmMattinaA") || null;
  deliveries[i].scarico_pomeriggio_da = val("dmPomeriggioDa") || null;
  deliveries[i].scarico_pomeriggio_a = val("dmPomeriggioA") || null;
  const unloadMinutes = parseInt(val("dmScarico")||10);
  if(unloadMinutes !== parseInt(deliveries[i].tempo_scarico_min)) deliveries[i].tempo_scarico_auto = false;
  deliveries[i].tempo_scarico_min = unloadMinutes;
  deliveries[i].ztl = boolVal("dmZtl");
  deliveries[i].sponda = boolVal("dmSponda");
  deliveries[i].peso_kg = parseFloat(val("dmPeso")||0);
  deliveries[i].colli = parseInt(val("dmColli")||0);
  deliveries[i].note = val("dmNote") || null;
  closeDeliveryDetailsModal();
  renderDeliveries();
  markRouteNeedsRecalculation("Le specifiche della consegna sono state modificate. Premi Calcola percorso per aggiornare il risultato.");
  toast("Dettagli consegna aggiornati.");
}


function removeDelivery(i){
  deliveries.splice(i,1);
  if(editingDeliveryIndex===i) cancelDeliveryEdit();
  renderDeliveries();
  loadCustomerPicker();
  markRouteNeedsRecalculation("Una consegna è stata rimossa. Premi Calcola percorso per aggiornare il risultato.");
}

function warnTypeCounts(consegne){
  const counts = {sponda:0, ztl:0, pedonale:0, attesa:0, critici:0};
  (consegne||[]).forEach(d=>{
    const w = (d.warning||"").toLowerCase();
    if(w.split(";").some(part=>part.trim()&&!part.includes("cliente in zona ztl")&&!part.includes("cliente in area pedonale")&&!part.includes("cliente in ztl"))) counts.critici++;
    if(w.includes("sponda")) counts.sponda++;
    if(d.ztl||w.includes("ztl")) counts.ztl++;
    if(d.pedestrian_area||w.includes("pedonale")) counts.pedonale++;
    if((parseFloat(d.attesa_min)||0)>0 || w.includes("attesa") || w.includes("apertura")) counts.attesa++;
  });
  return counts;
}
function warningBadges(warning){
  if(!warning) return `<span class="gf-badge" data-status="success">OK</span>`;
  return String(warning).split(";").map(x=>x.trim()).filter(Boolean).map(x=>{
    const low=x.toLowerCase();
    const attrs = low.includes("sponda") || low.includes("non fattibile") || low.includes("chiusura") ? 'data-status="danger"' : (low.includes("ztl") ? 'data-kind="ztl"' : 'data-status="warning"');
    return `<span class="gf-badge" ${attrs}>${esc(x)}</span>`;
  }).join(" ");
}

function cleanDeliveryForPayload(d){
  return {
    ...(globalThis.GFOrderPlanning?.metadata(d)||{}),
    customer_id: d.customer_id || null, cliente_nome: d.cliente_nome, indirizzo: d.indirizzo,
    lat: d.lat ?? null, lon: d.lon ?? null, stato_geocodifica: d.stato_geocodifica || null,
    indirizzo_geocodificato: d.indirizzo_geocodificato || null, geocoding_token: d.geocoding_token || null,
    peso_kg: parseFloat(d.peso_kg)||0, colli: parseInt(d.colli)||0,
    scarico_mattina_da: d.scarico_mattina_da || null, scarico_mattina_a: d.scarico_mattina_a || null,
    scarico_pomeriggio_da: d.scarico_pomeriggio_da || null, scarico_pomeriggio_a: d.scarico_pomeriggio_a || null,
    tempo_scarico_min: parseInt(d.tempo_scarico_min ?? 10), tempo_scarico_auto: d.tempo_scarico_auto ?? null, ztl: !!d.ztl, pedestrian_area: !!d.pedestrian_area, sponda: !!d.sponda, note: d.note || null
  };
}
function routePayloadFromResult(){
  return {
    route_id: lastRouteResult?.id || null,
    driver_schedule:lastRouteResult?.driver_schedule||GFDriverSchedules.routePayload().driver_schedule,
    nome: lastRouteResult?.nome || val("routeName") || "Giro consegne",
    data_giro: lastRouteResult?.data_giro || val("routeDate"),
    orario_partenza: lastRouteResult?.orario_partenza || val("routeStart") || "08:00",
    deposit_id: parseInt(lastRouteResult?.deposit_id || val("routeDeposit")),
    vehicle_id: (lastRouteResult?.vehicle_id || val("routeVehicle")) ? parseInt(lastRouteResult?.vehicle_id || val("routeVehicle")) : null,
    driver_id: (lastRouteResult?.driver_id || val("routeDriver")) ? parseInt(lastRouteResult?.driver_id || val("routeDriver")) : null,
    rientro_deposito: lastRouteResult?.rientro_deposito ?? boolVal("returnDepot"),
    prezzo_carburante_litro: parseFloat(lastRouteResult?.prezzo_carburante_litro || val("fuelPrice") || 0),
    energy_price_mode: document.querySelector('input[name="energyPriceMode"]:checked')?.value || lastRouteResult?.energy_price_mode || "manual",
    energy_price_primary: parseFloat(val("fuelPrice")||lastRouteResult?.energy_price_primary||0), energy_price_electric: parseFloat(val("electricityPrice")||lastRouteResult?.energy_price_electric||0),
    consegne: (lastRouteResult?.consegne || deliveries).map(cleanDeliveryForPayload)
  };
}
async function recalcManualRoute(reason="Ordine modificato manualmente. Percorso ricalcolato."){
  if(!lastRouteResult) return;
  const box = document.getElementById("routePreviewResult");
  try{
    showTab("route-preview");
    if(box) box.insertAdjacentHTML("afterbegin", `<div class="gf-loading" role="status">Ricalcolo percorso in corso...</div>`);
    const r = await api("/api/routes/recalculate-manual", {method:"POST", body:JSON.stringify(routePayloadFromResult())});
    deliveries = (r.consegne || []).map(cleanDeliveryForPayload);
    customerPlanningStepOpenedV68 = true;
    updateRoutePlanningGateV68();
    renderDeliveries();
    renderRouteResult(r, "routePreviewResult", false);
    const inlineHint = document.getElementById("routePlanningInlineHint");
    if(inlineHint) inlineHint.classList.remove("hidden");
    toast(reason);
    loadRoutes();
  }catch(e){ alert(e.message); }
}
function resultDragStart(ev, idx){ draggedStopIndex = idx; ev.dataTransfer.effectAllowed = "move"; }
function resultDragOver(ev){ ev.preventDefault(); }
function resultDrop(ev, idx){
  ev.preventDefault();
  if(draggedStopIndex === null || draggedStopIndex === idx || !lastRouteResult) return;
  const arr = lastRouteResult.consegne || [];
  const [moved] = arr.splice(draggedStopIndex, 1);
  arr.splice(idx, 0, moved);
  lastRouteResult.consegne = arr.map((d,i)=>({...d, ordine:i+1}));
  draggedStopIndex = null;
  recalcManualRoute();
}
function addExtraStopAfterResult(){
  document.getElementById("customerSearch")?.scrollIntoView({behavior:"smooth", block:"center"});
  toast("Seleziona il cliente, aggiungi la consegna e poi premi Calcola percorso.");
}


function clearRouteWorkspace(){
  customerDirectoryPlanning=false;
  globalThis.GFDriverSchedules?.route({});
  globalThis.GFFleetPlanning?.reset();
  globalThis.GFOrderPlanning?.leave();
  deliveries = [];
  lastRouteResult = null;
  editingRouteId = null;
  lastMapsUrl = "";
  editingDeliveryIndex = null;
  renderDeliveries();
  const result = document.getElementById("routePreviewResult");
  if(result) result.innerHTML = `<section class="gf-panel"><div class="gf-empty"><h2>Nessuna anteprima calcolata</h2><p>Seleziona gli ordini o i clienti da consegnare, poi passa alla pianificazione per configurare e calcolare il giro.</p><button type="button" class="gf-button" data-variant="primary" onclick="openPlanningSelection()">Seleziona consegne</button></div></section>`;
  const inlineHint = document.getElementById("routePlanningInlineHint");
  if(inlineHint) inlineHint.classList.add("hidden");
  set("routeName", "");
  set("routeDate", todayIso());
  set("routeStart", "");
  set("routeVehicle", "");
  set("routeDriver", "");
  set("fuelPrice", val("fuelPrice") || "1.75");
  updateDashboardStats();
  renderResourceSelects();
  customerPlanningStepOpenedV68 = false;
  refreshResourceAvailability();
  updateRoutePlanningGateV68();
}

async function programCurrentRoute(){
  if(!lastRouteResult || !lastRouteResult.id){
    alert("Calcola prima il percorso del giro.");
    return;
  }
  // Primo giro della guida: è di prova, non arriva all'autista e non resta tra i giri.
  if(window.GFTutor?.testing?.()){
    try{
      await GFTutor.testRoute(lastRouteResult.id);
      clearRouteWorkspace();
      await Promise.allSettled([loadDashboardHome(), loadRoutes(), loadVehicles(), loadDrivers()]);
      await refreshResourceAvailability();
      showTab("dashboard");
    }catch(e){
      alert(e.message || "Errore durante la prova di programmazione.");
    }
    return;
  }
  try{
    const previewReturn = lastRouteResult.orario_rientro_stimato;
    const programmed = await api(`/api/routes/${lastRouteResult.id}/program`, {method:"POST", body:"{}"});
    // Programmando, le tratte si ricalcolano con il traffico all'ora di partenza: se il rientro cambia, lo si dice.
    const toMin = t => { const [h, m] = String(t || "").split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
    const a = toMin(previewReturn), b = toMin(programmed?.orario_rientro_stimato);
    const shift = a == null || b == null ? 0 : ((b - a + 720 + 1440) % 1440) - 720;
    toast(Math.abs(shift) >= 10
      ? `Giro programmato. Con il traffico previsto il rientro passa dalle ${previewReturn} alle ${programmed.orario_rientro_stimato}.`
      : "Giro programmato correttamente. Lo trovi in Giri programmati.");
    await globalThis.GFOrderPlanning?.afterProgram?.().catch(()=>{});
    clearRouteWorkspace();
    // Sezioni indipendenti: si aggiornano insieme invece che una dopo l'altra.
    await Promise.allSettled([loadDashboardHome(), loadRoutes(), loadVehicles(), loadDrivers()]);
    await refreshResourceAvailability();
    showTab("dashboard-scheduled");
  }catch(e){
    alert(e.message || "Errore durante la programmazione del giro.");
  }
}

// «Elimina» nell'anteprima: la bozza viene annullata, gli ordini tornano da pianificare e
// si torna alla pianificazione con le fermate ancora compilate.
// Clienti già serviti da un altro giro programmato lo stesso giorno: probabile doppione.
function sameDayDuplicatesAlert(list){
  if(!Array.isArray(list) || !list.length) return "";
  const rows = list.slice(0, 5).map(x => `${esc(x.cliente_nome)} — già nel giro «${esc(x.route_nome || 'Giro')}»${x.orario_partenza ? ' delle ' + esc(x.orario_partenza) : ''}`).join('<br>');
  const more = list.length > 5 ? `<br>e altri ${list.length - 5}` : '';
  return `<div class="gf-alert" data-status="warning" role="note" data-same-day-duplicates><div class="gf-alert__body"><p class="gf-alert__title">${gfCount(list.length, 'cliente ha', 'clienti hanno')} già una consegna programmata lo stesso giorno</p><p class="gf-alert__text">${rows}${more}</p><p class="gf-alert__text">Controlla che non sia un doppione prima di programmare.</p></div></div>`;
}
window.sameDayDuplicatesAlert = sameDayDuplicatesAlert;

// Consegne previste di notte (22:00–6:00): spesso i clienti sono chiusi. Solo un avviso, non blocca.
function nightDeliveriesAlert(consegne){
  const night = (consegne || []).filter(c => {
    const h = Number(String(c.arrivo_stimato || "").slice(0, 2));
    return /^\d{2}:\d{2}/.test(String(c.arrivo_stimato || "")) && (h >= 22 || h < 6);
  });
  if(!night.length) return "";
  return `<div class="gf-alert" data-status="warning" role="note"><div class="gf-alert__body"><p class="gf-alert__title">${gfCount(night.length, "consegna prevista", "consegne previste")} di notte (22:00–6:00)</p><p class="gf-alert__text">Controlla che i clienti possano ricevere a quell’ora, oppure sposta l’orario di partenza.</p></div></div>`;
}

async function cancelCurrentPreviewRoute(){
  if(!lastRouteResult || !lastRouteResult.id){ showTab("giro"); return; }
  if(!confirm("Eliminare questo giro? La bozza viene eliminata e gli ordini collegati tornano da pianificare.")) return;
  try{
    await api(`/api/routes/${Number(lastRouteResult.id)}/cancel`, {method:"POST", body:"{}"});
    lastRouteResult = null;
    editingRouteId = null;
    await Promise.allSettled([loadRoutes(), refreshResourceAvailability()]);
    // Giro eliminato: si riparte dagli Ordini (o dai Clienti), non dalla programmazione vuota.
    openPlanningSelection();
  }catch(e){
    alert(e.message || "Errore durante l'annullamento del giro.");
  }
}

async function openProgrammedRouteForEdit(id, goToPlanning=false){
  customerDirectoryPlanning=false;
  globalThis.GFOrderPlanning?.leave();
  try{
    const r = await api(`/api/routes/${id}`);
    const st = r.status || "programmato";
    globalThis.GFFleetPlanning?.reset();
    showTab("giro");
    set("routeName", r.nome || "Giro consegne");
    set("routeDate", r.data_giro || todayIso());
    set("routeStart", r.orario_partenza || "");
    set("routeDeposit", r.deposit_id || "");
    set("fuelPrice", r.energy_price_primary ?? r.prezzo_carburante_litro ?? val("fuelPrice") ?? "1.75");
    set("electricityPrice", r.energy_price_electric ?? val("electricityPrice") ?? "0.30");
    const savedMode=document.querySelector(`input[name="energyPriceMode"][value="${r.energy_price_mode||'manual'}"]`); if(savedMode)savedMode.checked=true;
    set("returnDepot", r.rientro_deposito ? "true" : "false");
    await refreshResourceAvailability();
    set("routeVehicle", r.vehicle_id || "");
    set("routeDriver", r.driver_id || "");
    globalThis.GFDriverSchedules?.route(r.driver_schedule);
    await updateRouteEnergyPricingV895();
    deliveries = (r.consegne || []).map(cleanDeliveryForPayload);
    customerPlanningStepOpenedV68 = true;
    updateRoutePlanningGateV68();
    renderDeliveries();
    lastRouteResult = r;
    editingRouteId = ["bozza","programmato"].includes(st) ? r.id : null;
    globalThis.GFOrderPlanning?.opened(r);
    lastMapsUrl = r.google_maps_url || "";
    if(goToPlanning && (st === "programmato" || st === "bozza")){
      document.getElementById("tab-giro")?.scrollIntoView({behavior:"smooth", block:"start"});
      toast("Giro caricato: modifica i dati e ricalcola il percorso.");
      return;
    }
    if(st === "programmato" || st === "bozza"){
      renderRouteResult(r, "routePreviewResult", false);
      showTab("route-preview");
      toast("Giro aperto in anteprima. Torna alla pianificazione per modificare e ricalcolare.");
    }else{
      renderRouteResult(r, "routePreviewResult", true);
      showTab("route-preview");
      toast("Giro aperto in sola visualizzazione.");
    }
    document.getElementById("routePreviewResult")?.scrollIntoView({behavior:"smooth", block:"start"});
  }catch(e){ alert(e.message); }
}


// Intestazione dell'anteprima di un giro singolo nella barra in alto (titolo, stato, «indietro»).
// Riapplicata da syncWorkspaceTopbar a ogni apertura della pagina; non tocca la suddivisione multi-mezzo.
let gfRoutePreviewHeader = null;
function gfApplyRoutePreviewTopbar(){
  const h = gfRoutePreviewHeader, tab = document.getElementById("tab-route-preview");
  if(!h || !tab || tab.classList.contains("hidden") || !document.querySelector("#routePreviewResult [data-route-preview]")) return;
  document.querySelector(".gf-header__titles")?.classList.remove("gf-hidden");
  const title = document.getElementById("workspacePageTitle"), subtitle = document.getElementById("workspacePageSubtitle"), badge = document.getElementById("workspacePageBadge");
  if(title) title.textContent = h.title;
  if(subtitle) subtitle.textContent = h.subtitle;
  if(badge){ badge.hidden = false; badge.textContent = h.badge.text; badge.dataset.status = h.badge.status; }
  gfRouteDetailBack("Torna alla pianificazione", ()=>showTab("giro"));
}
function renderRouteResult(r, targetId="routeResult", fromHistory=false){
  lastRouteResult = r;
  lastMapsUrl = r.google_maps_url || "";
  const consegne = r.consegne || [];
  const target = document.getElementById(targetId);
  const routeStatus = r.status || "bozza";
  const isDraft = routeStatus === "bozza";
  const isProgrammable = !fromHistory && !!r.id && (routeStatus === "bozza" || routeStatus === "programmato");
  const title = fromHistory ? `Risultato giro salvato` : (isProgrammable ? `Anteprima giro da programmare` : `Anteprima giro`);
  const icon = (name) => {
    const paths = {clock:'<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',return:'<path d="M9 7H5l4-4M5 7h10a5 5 0 0 1 0 10H9m0-4-4 4 4 4"/>',distance:'<path d="m12 3 6 9-6 9-6-9zM6 12h12m-6-9v18"/>',fuel:'<path d="M5 21V4h9v17M5 9h9m0 4h2v5a2 2 0 0 0 4 0v-8l-3-3M3 21h13"/>',euro:'<path d="M17 6a7 7 0 1 0 0 12M4 10h11M4 14h10"/>',print:'<path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z"/>',calendar:'<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 11h16m-11 4h2m3 0h2m-7 3h2"/>',map:'<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',truck:'<path d="M3 5h12v13H3zM15 10h3l3 4v4h-6"/><circle cx="7" cy="19" r="2"/><circle cx="18" cy="19" r="2"/>'};
    return '<svg viewBox="0 0 24 24" aria-hidden="true">'+paths[name]+'</svg>';
  };
  // Tabella delle fermate come quella dei più mezzi (24/11/2026): #, Cliente con indirizzo, Avvisi, Arrivo, Scarico, Km, Azioni.
  const previewDepot = {...r, consegne};
  const stopCells = (title, arrival) => [['#',''],['Cliente',title],['Avvisi',''],['Arrivo',arrival],['Scarico',''],['Km tappa',''],['Azioni','']];
  const stopAlerts = warning => warning ? warningBadges(warning) : '<span class="gf-muted">—</span>';
  let rows = gfDepartureRow(previewDepot, stopCells(GF_DEPARTURE_TITLE, `<strong>${gfDeparturePlanned(r)}</strong>`)) + GFDriverBreaks.table(r,0,7);
  consegne.forEach((d,idx)=>{
    const dragAttrs = fromHistory ? "" : `draggable="true" ondragstart="resultDragStart(event, ${idx})" ondragover="resultDragOver(event)" ondrop="resultDrop(event, ${idx})"`;
    // Maniglia a sinistra del numero: la riga si trascina per cambiare l'ordine delle fermate.
    const handle = fromHistory ? '' : `<span class="gf-icon-button" title="Trascina per spostare la fermata" aria-hidden="true"><svg class="gf-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14"/></svg></span>`;
    const arrival = d.arrivo_fisico || d.arrivo_stimato || "-", start = d.inizio_servizio || d.arrivo_stimato || "";
    const wait = Math.round(parseFloat(d.attesa_min) || 0);
    const startNote = start && start !== arrival ? `<br><small class="gf-muted">Inizio scarico: ${esc(start)}${wait ? ` · attesa ${wait} min` : ''}</small>` : '';
    rows += `<tr data-preview-stop ${dragAttrs}>
      <td data-label="#"><span class="gf-cluster" data-gap="xs">${handle}<span class="gf-stop__number">${esc(d.ordine ?? idx+1)}</span></span></td>
      <td data-label="Cliente"><strong>${esc(d.cliente_nome)}</strong><br><span class="gf-muted">${esc(d.indirizzo)}</span>${d.time_window_violation ? `<br><span class="gf-badge" data-status="danger">Finestra non rispettata · ${Number(d.lateness_min||0).toFixed(1)} min</span>` : ""}</td>
      <td data-label="Avvisi">${stopAlerts(d.warning)}</td>
      <td data-label="Arrivo">${esc(arrival)}${startNote}</td>
      <td data-label="Scarico">${gfUnloadCell(d)}</td>
      <td data-label="Km tappa">${d.km_tappa == null ? "-" : gfDecimal(d.km_tappa)}</td>
      <td data-label="Azioni"><details class="gf-dropdown" data-preview-stop-actions><summary class="gf-icon-button" aria-label="Azioni fermata ${idx+1}">›</summary><div data-gf-menu data-preview-stop-tools><a class="gf-button" data-variant="ghost" target="_blank" rel="noopener" href="${mapsAddressUrl(d.indirizzo, d)}" title="Apri fermata su Maps">📍 Apri su Maps</a><button type="button" class="gf-button" data-variant="ghost" onclick="copyText('${esc(d.indirizzo).replace(/'/g,"\\'")}', 'Indirizzo copiato')" title="Copia indirizzo">⧉ Copia indirizzo</button>${deliverySignatureAction(d, r.driver_name)} ${trackingButton(d, r)}</div></details></td>
    </tr>`+GFDriverBreaks.table(r,idx+1,7);
  });
  // Clienti raggiungibili solo in traghetto: esclusi dal giro fino alla gestione dei biglietti.
  // Come ogni altro avviso, compaiono nella tabella accanto alla fermata, non in un riquadro.
  const excluded = r.consegne_escluse || [];
  excluded.forEach(d=>{
    rows += `<tr data-preview-excluded>
      <td data-label="#">—</td>
      <td data-label="Cliente"><strong>${esc(d.cliente_nome)}</strong><br><span class="gf-muted">${esc(d.indirizzo||"-")}</span></td>
      <td data-label="Avvisi"><span class="gf-badge" data-status="danger">Esclusa dal giro: raggiungibile solo in traghetto, pianificala a parte</span></td>
      <td data-label="Arrivo">-</td><td data-label="Scarico">-</td><td data-label="Km tappa">-</td>
      <td data-label="Azioni"></td>
    </tr>`;
  });
  rows += gfReturnRow(previewDepot, stopCells(GF_RETURN_TITLE, `<strong>${gfReturnPlanned(r)}</strong>`));
  const day = r.data_giro ? dashScheduledDayLabel(r.data_giro).toLowerCase() : "";
  const kicker = [fromHistory ? "Giro salvato" : "Anteprima", day].filter(Boolean).join(" · ");
  const badge = isProgrammable
    ? (routeStatus === "programmato" ? {status:"warning", text:"Programmato"} : {status:"info", text:"Da programmare"})
    : {status:"neutral", text:fromHistory ? "Salvato" : "Bozza"};
  const energy = gfRouteEnergyMetric(r);
  const canRefresh = !fromHistory && r.id && ["bozza","programmato"].includes(routeStatus);
  const etaNote = r.traffic_status === "unavailable" ? " · traffico non disponibile, usati i tempi stradali salvati" : "";
  const tollKnown = r.toll_estimated_eur != null;
  const tollNote = !tollKnown ? "non disponibili" : r.toll_status === "partial" ? "stima parziale"
    : Number(r.toll_estimated_eur) > 0 ? "stima sul percorso" : "nessun pedaggio";
  const mapsLink = r.google_maps_url ? `<a class="gf-button" data-variant="secondary" target="_blank" rel="noopener noreferrer" href="${esc(r.google_maps_url)}">${icon("map").replace('<svg ','<svg class="gf-icon" ')}<span>Apri in Google Maps</span></a>` : "";
  // Autista e mezzo nel sottotitolo; costi già nelle card in alto, niente riquadro di riepilogo.
  const crew = `Autista ${r.driver_name || "non assegnato"} · Mezzo ${r.vehicle_name || "non assegnato"}`;
  // «Programma giro» nella barra flottante in basso al centro, come le altre azioni principali.
  const programBar = isProgrammable ? `<div class="gf-savebar" data-floating role="region" aria-label="Programmazione del giro" data-preview-program-bar>
      <span>Controlla fermate e avvisi, poi programma il giro.</span>
      <button type="button" class="gf-button" data-variant="danger" data-preview-cancel onclick="cancelCurrentPreviewRoute()">Elimina</button>
      <button type="button" class="gf-button" data-variant="primary" data-preview-program onclick="programCurrentRoute()">Programma giro</button>
    </div>` : "";
  // Nella pagina anteprima titolo, stato e «indietro» stanno nella barra in alto, come nelle altre pagine.
  const inPreviewTab = targetId === "routePreviewResult";
  if(inPreviewTab){
    gfRoutePreviewHeader = {title:r.nome || title, subtitle:kicker+" · "+crew, badge};
  }
  target.innerHTML = `<section class="gf-stack" data-gap="lg" data-route-preview>
    ${inPreviewTab ? "" : gfRouteDetailHeader(kicker+" · "+crew, r.nome || title, `<span class="gf-badge" data-status="${badge.status}" data-dot>${esc(badge.text)}</span>`)}
    ${r.driver_schedule_error ? `<div class="gf-alert" data-status="danger" role="alert"><div class="gf-alert__body"><p class="gf-alert__text">${esc(r.driver_schedule_error)}</p></div></div>` : ""}
    ${nightDeliveriesAlert(consegne)}
    ${sameDayDuplicatesAlert(r.clienti_gia_programmati)}
    <div class="gf-stat-strip" data-icons="side" data-fit data-preview-metrics aria-label="Numeri del giro">
      ${gfStatCell("home","neutral","Partenza", r.orario_partenza || "-", r.orario_rientro_stimato ? "rientro "+r.orario_rientro_stimato : "dal deposito")}
      ${gfStatCell("route","2","Percorso", r.totale_km == null ? "-" : gfDecimal(r.totale_km), "km")}
      ${gfStatCell("pin","4","Fermate", String(consegne.length), "", "", "sm")}
      ${gfStatCell("euro","5",energy.electric ? "Costo energia" : "Costo carburante", dashScheduledMoney(r.costo_carburante), "")}
      ${gfStatCell("toll","1","Pedaggi", tollKnown ? dashScheduledMoney(r.toll_estimated_eur) : "—", tollNote)}
    </div>
    <section class="gf-panel" data-preview-stops aria-labelledby="previewStopsTitle">
      <header class="gf-panel__header"><div><h3 class="gf-panel__title" id="previewStopsTitle">Dettaglio delle fermate</h3><p class="gf-muted">${gfCount(consegne.length,"fermata pianificata","fermate pianificate")} · ${esc(r.eta_label || "orari stimati")}${etaNote}</p></div>
        <span class="gf-cluster" data-preview-actions>
          ${canRefresh ? `<button type="button" class="gf-button" data-variant="secondary" onclick="refreshRouteTraffic(${Number(r.id)}, '${targetId}', 'preview')">Aggiorna ETA con traffico</button>` : ""}
          ${r.id ? "" : mapsLink}
          ${r.id ? `<button type="button" class="gf-button" data-variant="secondary" data-preview-map-jump onclick="document.getElementById('routeGoogleMapV74_${r.id}').scrollIntoView({behavior:'smooth',block:'center'})">${icon('map').replace('<svg ','<svg class="gf-icon" ')}Visualizza su mappa</button>` : ''}
          ${r.id && currentSessionUser?.limits?.has_ai ? `<button type="button" class="gf-button" data-variant="secondary" onclick="explainRouteSequenceAIv67(${r.id})">Spiega sequenza giro AI</button>` : ""}
          <button type="button" class="gf-button" data-variant="primary" data-preview-print title="Stampa dettaglio fermate" aria-label="Stampa dettaglio fermate" onclick="printStopsTable()">${icon('print').replace('<svg ','<svg class="gf-icon" ')}</button>
        </span>
      </header>
      <div id="routeAiExplanationV67" class="gf-alert hidden" data-status="info"></div>
      <div class="gf-table-wrap"><table class="gf-table" data-gf-responsive="cards"><thead><tr><th scope="col">#</th><th scope="col">Cliente</th><th scope="col">Avvisi</th><th scope="col">Arrivo</th><th scope="col">Scarico</th><th scope="col">Km tappa</th><th scope="col">Azioni</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
    <div class="gf-stack" data-gap="lg" data-preview-layout>
      ${r.id ? `<section class="gf-panel" data-preview-map aria-labelledby="previewMapTitle">
        <header class="gf-panel__header"><div><h3 class="gf-panel__title" id="previewMapTitle">Percorso calcolato</h3><p class="gf-muted">Ordine delle fermate ottimizzato</p></div>${mapsLink}</header>
        <div class="gf-panel__body">
          <div id="routeGoogleMapV74_${r.id}" class="gf-route-panel__canvas"><div class="gf-loading" role="status">Caricamento mappa...</div></div>
          <small class="gf-muted">La mappa visualizza la sequenza calcolata. <button type="button" class="gf-button" data-variant="link" data-size="sm" onclick="renderRouteGoogleMapV74(${r.id}, 'routeGoogleMapV74_${r.id}')">Ricarica mappa</button></small>
        </div>
      </section>` : ""}
    </div>
    ${programBar}
  </section>`;
  if(inPreviewTab) gfApplyRoutePreviewTopbar();
  if(r.id){ setTimeout(()=>renderRouteGoogleMapV74(r.id, `routeGoogleMapV74_${r.id}`), 120); }
}

async function loadRoadMapLibrary(){
  if(window.L) return true;
  if(window.__gfRoadMapLoading) return window.__gfRoadMapLoading;
  window.__gfRoadMapLoading = new Promise((resolve, reject)=>{
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);
    const script = document.createElement('script');
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.onload = ()=>resolve(true);
    script.onerror = ()=>reject(new Error('Impossibile caricare la mappa'));
    document.head.appendChild(script);
  });
  return window.__gfRoadMapLoading;
}


function decodeGooglePolylineV75(encoded){
  if(!encoded) return [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;
  const coordinates = [];
  while(index < len){
    let b, shift = 0, result = 0;
    do{
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    }while(b >= 0x20 && index < len);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;

    shift = 0;
    result = 0;
    do{
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    }while(b >= 0x20 && index < len);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;

    coordinates.push({lat: lat / 1e5, lng: lng / 1e5});
  }
  return coordinates;
}

function markerLabelV74(text){
  return {text: String(text), color: '#ffffff', fontWeight: '800', fontSize: '13px'};
}

async function renderRouteGoogleMapV74(routeId, elementId){
  const el = document.getElementById(elementId);
  if(!el) return;
  if(el.__gfRoadMap){el.__gfRoadMap.remove();el.__gfRoadMap=null;}
  el.innerHTML = '<div class="gf-loading" role="status">Caricamento mappa...</div>';
  try{
    const data = await api(`/api/routes/${routeId}/map-data`);
    await loadRoadMapLibrary();
    const depot = data.depot || {};
    const points = [];
    if(depot.lat != null && depot.lon != null) points.push({lat:depot.lat,lon:depot.lon,name:depot.name,address:depot.address,order:'D'});
    const stops = data.stops || [];
    stops.filter(s=>s.lat != null && s.lon != null).forEach(s=>points.push(s));
    if(points.length < 2){
      el.innerHTML = '<div class="gf-empty"><p>Coordinate insufficienti per visualizzare il giro.</p></div>';
      return;
    }
    el.innerHTML = '';
    const map = L.map(el);
    el.__gfRoadMap = map;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    const bounds = L.latLngBounds(points.map(p=>[p.lat,p.lon]));
    points.forEach(p=>{
      L.marker([p.lat,p.lon], {icon:L.divIcon({className:'gf-road-marker',html:esc(p.order),iconSize:[30,30]})})
       .addTo(map).bindPopup('<strong>'+esc(p.name||'Deposito')+'</strong><br>'+esc(p.address||'')+
         (p.arrival ? '<br>Arrivo previsto: '+esc(p.arrival) : ''));
    });
    const encoded = data.road_polyline?.encoded_polylines || (data.road_polyline?.encoded_polyline ? [data.road_polyline.encoded_polyline] : []);
    for(const line of encoded){
      const path = decodeGooglePolylineV75(line).map(p=>[p.lat,p.lng]);
      if(path.length>1){L.polyline(path,{color:'#2563eb',weight:5}).addTo(map);path.forEach(p=>bounds.extend(p));}
    }
    if(!encoded.length){
      const path=points.map(p=>[p.lat,p.lon]);
      if(data.return_depot)path.push(path[0]);
      L.polyline(path,{color:'#64748b',weight:3,dashArray:'5 7'}).addTo(map);
      const note=document.createElement('div');note.className='gf-alert';note.dataset.status='warning';
      note.textContent='Anteprima dell’ordine delle fermate. Il percorso stradale viene salvato alla programmazione.';
      el.appendChild(note);
    }
    map.fitBounds(bounds,{padding:[25,25]});
  }catch(e){
    el.innerHTML = '<div class="gf-empty"><strong>Mappa non disponibile</strong><p>'+esc(e.message)+'</p></div>';
  }
}

async function refreshRouteTraffic(routeId, targetId="routeResult", context="preview"){
  try{
    const r=await api(`/api/routes/${routeId}/refresh-traffic`,{method:"POST"});
    if(context==="scheduled"){await loadDashboardScheduledPage(routeId);}
    else if(context==="preview"){renderRouteResult(r,targetId);}
    else{renderUnifiedRouteView(r,targetId,context);}
    toast(r.traffic_status==="updated" ? "ETA aggiornati" : "Salvati ETA senza traffico");
  }catch(e){alert(e.message);}
}

async function explainRouteSequenceAIv67(routeId){
  const box = document.getElementById("routeAiExplanationV67");
  if(!box) return;
  box.classList.remove("hidden");
  box.innerHTML = "<strong>Perché questa sequenza?</strong><p>Generazione spiegazione AI in corso...</p>";
  try{
    const r = await api(`/api/routes/${routeId}/ai-explanation`, {method:"POST"});
    box.innerHTML = `<strong>Perché GiroFacile ha scelto questa sequenza?</strong><p>${esc(r.text || "Nessuna spiegazione generata.")}</p>`;
  }catch(e){
    box.innerHTML = `<strong>Spiegazione non disponibile</strong><p>Non è stato possibile generare la spiegazione. Riprova più tardi.</p>`;
  }
}

function validateRouteCalculation(){
  const missing = routePlanningMissingFieldsV68();
  const labels = {
    data: 'una data valida (oggi o successiva)',
    'orario partenza': 'l’orario di partenza', deposito: 'il deposito',
    mezzo: 'il mezzo', autista: 'l’autista',
    'prezzo carburante': 'un prezzo carburante maggiore di zero',
    'prezzo energia': 'un prezzo energia maggiore di zero',
    'turno e pause autista': 'gli orari del turno e delle pause dell’autista',
    'turni e pause autisti': 'gli orari dei turni e delle pause degli autisti'
  };
  if(globalThis.GFFleetPlanning?.active()){
    labels.mezzo = 'un mezzo diverso per ogni giro';
    labels.autista = 'un autista diverso per ogni giro';
  }
  let text = missing.length ? 'Attenzione: inserisci o correggi '+missing.map(field=>labels[field]||field).join(', ')+' per poter calcolare il percorso.' : '';
  if(!text && !deliveries.length)text='Attenzione: seleziona almeno un ordine o un cliente da consegnare per poter calcolare il percorso.';
  const box=document.getElementById('orderPlanningProceedMessage');
  if(box){
    box.textContent=text;box.hidden=!text;box.dataset.state='error';
    if(text){box.scrollIntoView({behavior:'smooth',block:'center'});box.focus({preventScroll:true});}
  }
  return !text;
}

async function optimizeRoute(){
  if(!validateRouteCalculation())return;
  if(globalThis.GFOrderPlanning && !await GFOrderPlanning.beforeCalculate())return;
  if(globalThis.GFFleetPlanning?.active())return GFFleetPlanning.calculate();
  if(!routePlanningDetailsCompleteV68()){
    updateRoutePlanningGateV68();
    alert("Completa prima tutti i dati del giro: data, orario, deposito, mezzo, autista e prezzo carburante.");
    return;
  }
  if(!deliveries.length){ alert("Aggiungi almeno una consegna"); return; }
  if(!val("routeDate") || !val("routeStart")){ alert("Seleziona prima data e orario di partenza"); return; }
  if(!routeDateIsValid()){ alert("Non puoi programmare un giro in una data precedente a oggi"); enforceRouteDateMin(); return; }
  await refreshResourceAvailability();
  const payload = {...GFDriverSchedules.routePayload(),nome:val("routeName") || "Giro consegne", data_giro:val("routeDate"), orario_partenza:val("routeStart"), deposit_id:parseInt(val("routeDeposit")),
    vehicle_id:val("routeVehicle") ? parseInt(val("routeVehicle")) : null, driver_id:val("routeDriver") ? parseInt(val("routeDriver")) : null, rientro_deposito:boolVal("returnDepot"), prezzo_carburante_litro:parseFloat(val("fuelPrice")||0), energy_price_mode:(document.querySelector('input[name="energyPriceMode"]:checked')?.value||"manual"), energy_price_primary:parseFloat(val("fuelPrice")||0), energy_price_electric:parseFloat(val("electricityPrice")||0), consegne:deliveries};
  const box = document.getElementById("routePreviewResult");
  if(box) box.innerHTML = `<section class="gf-panel"><div class="gf-loading" role="status">Calcolo anteprima giro in corso...</div></section>`;
  // Schermata di attesa a tutto schermo: almeno 2 secondi anche se il calcolo è più rapido.
  const wait = globalThis.GFDesignSystem?.showWait({title:"Sto calcolando il giro", messages:["Calcolo le distanze tra i clienti…","Ottimizzo l’ordine delle fermate…","Stimo gli orari di arrivo…"]});
  showTab("route-preview");
  try{
    const editingOrderRoute=globalThis.GFOrderPlanning?.routeId() || (lastRouteResult?.id && deliveries.some(d=>d.order_refs?.length) ? lastRouteResult.id : null);
    if(editingOrderRoute)payload.route_id=editingOrderRoute;
    else if(editingRouteId)payload.route_id=editingRouteId;
    const r = await api(editingOrderRoute?"/api/routes/recalculate-manual":"/api/routes/optimize", {method:"POST", body:JSON.stringify(payload)});
    if(r?.id)editingRouteId=r.id;
    await wait?.close();
    globalThis.GFOrderPlanning?.calculated(r);
    deliveries = (r.consegne || []).map(cleanDeliveryForPayload);
    customerPlanningStepOpenedV68 = true;
    updateRoutePlanningGateV68();
    renderDeliveries();
    renderRouteResult(r, "routePreviewResult", false);
    const setText = (id,val)=>{ const el=document.getElementById(id); if(el) el.textContent=val; };
    setText("summaryKm", gfKm(r.totale_km));
    setText("summaryTime", Math.round(r.totale_minuti) + " min");
    setText("summaryCost", "€ " + (r.costo_totale ?? r.costo_carburante));
    loadRoutes();
    await loadVehicles();
    await loadDrivers();
    await refreshResourceAvailability();
    document.getElementById("routePreviewResult")?.scrollIntoView({behavior:"smooth", block:"start"});
  }catch(e){
    await wait?.close();
    const msg = e.message || "Errore sconosciuto";
    const lower = msg.toLowerCase();
    // Il consiglio segue la causa: turno, risorse occupate, indirizzo; altrimenti un invito generico.
    const hint = lower.includes("turno") ? "Torna alla pianificazione e cambia l'orario di partenza o il turno dell'autista, poi ricalcola."
      : lower.includes("non disponibile") || lower.includes("già assegnato") ? "Scegli un altro mezzo/autista oppure modifica l'orario del giro."
      : lower.includes("indirizz") ? "Controlla l'indirizzo indicato, rendilo più completo e riprova."
      : "Torna alla pianificazione, correggi i dati e riprova.";
    const ticketBtn = e.errorId ? `<button type="button" class="gf-button" data-variant="secondary" onclick="openSupportPanelV49(${e.errorId})">Invia ticket assistenza</button>` : "";
    if(box) box.innerHTML = `
      <div class="gf-alert" data-status="danger" role="alert"><div class="gf-alert__body gf-stack">
        <strong class="gf-alert__title">Errore calcolo percorso</strong>
        <p class="gf-alert__text">${esc(msg)}</p>
        <small class="gf-muted">${esc(hint)}</small>
        <div class="gf-cluster"><button type="button" class="gf-button" data-variant="primary" onclick="showTab('giro')">Torna alla pianificazione</button>${ticketBtn}</div>
      </div></div>`;
  }
}
// Lo Storico (settimana, ricerca, filtri e dettaglio dei giri conclusi) è disegnato da history.js.
async function loadRoutes(){
  await window.GFHistory.load();
}
async function openSavedRoute(id){
  try{ await window.GFHistory.load(id); }catch(e){ alert(e.message); }
}

function formatDateTimeLabel(value){
  if(!value) return "-";
  try{
    const d = new Date(value);
    if(Number.isNaN(d.getTime())) return value;
    return d.toLocaleString("it-IT", {day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit"});
  }catch(e){ return value; }
}





if(window.location.pathname.startsWith("/reset-password/")){
  showResetPasswordPanel();
}else{
  checkLogin().catch(markAuthReady);
  // Se la verifica della sessione non risponde, il login compare comunque.
  setTimeout(markAuthReady, 6000);
}


/* Fix V3.6.1.1: forza la visualizzazione corretta dopo il login */
const originalGiroFacileLogin = login;
login = async function(){
  const result = await originalGiroFacileLogin.apply(this, arguments);
  setTimeout(() => {
    const app = document.getElementById('app');
    const loginCard = document.getElementById('loginCard');
    if(app && !app.classList.contains('hidden')){
      showGestionaleAfterLogin();
    } else if(loginCard && app){
      // fallback: se il login originale ha salvato la sessione ma non ha nascosto bene la schermata
      const token = localStorage.getItem('token') || localStorage.getItem('authToken') || localStorage.getItem('girofacile_token');
      if(token){
        showGestionaleAfterLogin();
      }
    }
  }, 80);
  return result;
};



// ============================================================
// CHAT AUTISTI - centro comunicazioni Dashboard
// ============================================================
let driverChatThreadsCache = [];
let driverChatCenterDriverId = null;
let driverChatCenterPoll = null;

function chatTimeLabel(value){
  if(!value) return "";
  try{
    const d = new Date(value);
    return d.toLocaleString("it-IT", {day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit"});
  }catch(e){ return ""; }
}

function driverChatAvatar(thread){
  if(thread.driver_photo_url){
    return `<img src="${esc(thread.driver_photo_url)}" alt="${esc(thread.driver_name||'Autista')}">`;
  }
  const name = (thread.driver_name || "Autista").trim();
  const initials = name.split(/\s+/).slice(0,2).map(x=>x[0]||"").join("").toUpperCase() || "A";
  return esc(initials);
}

async function loadDriverChatNotifications(){
  if(featureLockedForTab("chat-autisti")){
    const badge = document.getElementById("sidebarChatBadge");
    if(badge) badge.classList.add("hidden");
    return;
  }
  try{
    const rows = await api('/api/driver/admin/chat-threads');
    const total = rows.reduce((sum,r)=>sum + Number(r.unread||0), 0);
    const badge = document.getElementById('sidebarChatBadge');
    if(badge){
      if(total > 0){ badge.textContent = total > 99 ? '99+' : String(total); badge.classList.remove('hidden'); }
      else badge.classList.add('hidden');
    }
  }catch(e){ console.warn('GiroFacile: operazione non completata', e); }
}

async function loadDriverChatCenter(driverId=null){
  if(showLockedOrProceed("chat-autisti")) return;
  const list = document.getElementById('driverChatThreadList');
  const count = document.getElementById('driverChatCenterCount');
  if(list) list.innerHTML = '<div class="gf-empty"><p>Caricamento conversazioni...</p></div>';
  try{
    driverChatThreadsCache = await api('/api/driver/admin/chat-threads');
    if(count) count.textContent = `${driverChatThreadsCache.length} chat`;
    renderDriverChatThreadList();
    const selectedId = driverId || driverChatCenterDriverId || (driverChatThreadsCache[0] && driverChatThreadsCache[0].driver_id);
    if(selectedId) await openDriverChatCenterThread(selectedId, false);
    else renderEmptyDriverChatRoom();
    await loadDriverChatNotifications();
  }catch(e){
    if(list) list.innerHTML = `<div class="gf-empty"><p>Errore caricamento chat: ${esc(e.message||'Errore')}</p></div>`;
  }
}

function renderDriverChatThreadList(){
  const list = document.getElementById('driverChatThreadList');
  if(!list) return;
  if(!driverChatThreadsCache.length){
    list.innerHTML = '<div class="gf-empty"><p>Nessuna conversazione. Le chat appariranno quando un autista scrive o quando apri la conversazione.</p></div>';
    return;
  }
  list.innerHTML = driverChatThreadsCache.map(t=>{
    const unread = Number(t.unread||0);
    const active = Number(t.driver_id) === Number(driverChatCenterDriverId);
    const last = t.last_message ? esc(t.last_message) : 'Nessun messaggio ancora';
    return `<button type="button" class="gf-list-item"${active?' aria-current="true"':''} onclick="openDriverChatCenterThread(${t.driver_id})">
      <span class="gf-avatar" aria-hidden="true">${driverChatAvatar(t)}</span>
      <span class="gf-list-item__main">
        <strong>${esc(t.driver_name||'Autista')}</strong>
        <small>${[t.route_name || 'Chat libera', chatTimeLabel(t.last_message_at) || t.date].filter(Boolean).map(esc).join(' · ')}</small>
        <small>${last}</small>
      </span>
      ${unread?`<span class="gf-badge" data-status="info">${unread}</span>`:''}
    </button>`;
  }).join('');
}

function renderEmptyDriverChatRoom(){
  const title = document.getElementById('driverChatRoomTitle');
  const sub = document.getElementById('driverChatRoomSubtitle');
  const box = document.getElementById('driverChatRoomMessages');
  const badge = document.getElementById('driverChatRoomBadge');
  if(title) title.textContent = 'Seleziona una chat';
  if(sub) sub.textContent = 'Apri una conversazione per leggere e rispondere all\'autista.';
  if(box) box.innerHTML = '<div class="gf-empty"><p>Nessuna chat selezionata.</p></div>';
  if(badge) badge.classList.add('hidden');
}

async function openDriverChatCenterThread(driverId, markRead=true){
  driverChatCenterDriverId = Number(driverId);
  renderDriverChatThreadList();
  const t = driverChatThreadsCache.find(x=>Number(x.driver_id)===Number(driverId));
  const title = document.getElementById('driverChatRoomTitle');
  const sub = document.getElementById('driverChatRoomSubtitle');
  const badge = document.getElementById('driverChatRoomBadge');
  if(title) title.textContent = t ? (t.driver_name || 'Autista') : 'Chat autista';
  if(sub) sub.textContent = t ? 'Conversazione diretta con l’amministratore' : 'Chat libera autista/amministratore';
  if(badge){
    const unread = t ? Number(t.unread||0) : 0;
    if(unread){ badge.textContent = `${unread} nuovi`; badge.classList.remove('hidden'); } else badge.classList.add('hidden');
  }
  await loadDriverChatCenterMessages(driverId, markRead);
  if(driverChatCenterPoll) clearInterval(driverChatCenterPoll);
  driverChatCenterPoll = setInterval(()=>loadDriverChatCenterMessages(driverId, false), 5000);
}

async function loadDriverChatCenterMessages(driverId, markRead=true){
  const box = document.getElementById('driverChatRoomMessages');
  if(!box) return;
  try{
    const data = await api(`/api/driver/admin/direct-chat/${driverId}?since_id=0&mark_read=${markRead?'true':'false'}`);
    const msgs = data.messages || [];
    if(!msgs.length){
      box.innerHTML = '<div class="gf-empty"><p>Nessun messaggio. Puoi scrivere all\'autista da qui.</p></div>';
    }else{
      box.innerHTML = msgs.map(m=>{
        const mine = m.sender_type === 'admin';
        const when = chatTimeLabel(m.created_at);
        return `<div class="gf-message"${mine?' data-from="me"':''}><span class="gf-message__bubble">${esc(m.message||'')}</span><small>${esc(m.sender_name || (mine?'Responsabile':'Autista'))} · ${esc(when)}</small></div>`;
      }).join('');
      box.scrollTop = box.scrollHeight;
    }
    if(markRead){
      await loadDriverChatCenterListSilently();
      await loadDriverChatNotifications();
    }
  }catch(e){
    box.innerHTML = `<div class="gf-empty"><p>Errore chat: ${esc(e.message||'Errore')}</p></div>`;
  }
}

async function loadDriverChatCenterListSilently(){
  if(featureLockedForTab("chat-autisti")) return;
  try{
    driverChatThreadsCache = await api('/api/driver/admin/chat-threads');
    const count = document.getElementById('driverChatCenterCount');
    if(count) count.textContent = `${driverChatThreadsCache.length} chat`;
    renderDriverChatThreadList();
  }catch(e){ console.warn('GiroFacile: operazione non completata', e); }
}

async function sendDriverChatCenterMessage(){
  if(showLockedOrProceed("chat-autisti")) return;
  if(!driverChatCenterDriverId){ toast('Seleziona una chat prima di inviare'); return; }
  const input = document.getElementById('driverChatCenterInput');
  const msg = (input.value || '').trim();
  if(!msg) return;
  input.value = '';
  try{
    await api(`/api/driver/admin/direct-chat/${driverChatCenterDriverId}`, {method:'POST', body:JSON.stringify({message:msg, sender_name:'Responsabile'})});
    await loadDriverChatCenterMessages(driverChatCenterDriverId, true);
    await loadDriverChatCenterListSilently();
  }catch(e){ toast('Errore invio messaggio: ' + (e.message||'Errore')); }
}

/* ------------------------------------------------------------------
   Dashboard operativa v2
   - sottopagine programmati / in corso / completati
   - controllo giro solo nelle sottopagine
   - stato in corso solo da avvio autista
   - fermate unica tabella con arrivo stimato aggiornato e note per cliente
------------------------------------------------------------------ */
let dashboardScheduledSelectedId = null;
let dashboardCompletedSelectedId = null;


function dashRouteItem(r, type){
  const completed = Math.max(0, Number(r.completed_count || 0));
  const missed = Math.max(0, Number(r.missed_count || 0));
  const remaining = Math.max(0, Number(r.remaining_count || 0));
  const total = Math.max(0, Number(r.consegne_count) || 0, completed + missed + remaining);
  const progressBase = Math.max(1, total);
  const completedPercent = Math.min(100, completed / progressBase * 100);
  const missedPercent = Math.min(100 - completedPercent, missed / progressBase * 100);
  const meta = `${esc(gfDateIt(r.data_giro)||"-")} · ${r.consegne_count||0} ${Number(r.consegne_count)===1?"consegna":"consegne"}${r.totale_km?` · ${gfKm(r.totale_km)}`:""}`;
  // Giro di oggi non partito in orario: al posto di «Programmato» lo stato «In ritardo» o «Da riprogrammare».
  const lateBadge = type === 'scheduled' && r.late_start && r.late_start.state !== 'non_avviato' ? gfLateStartBadge(r) : '';
  const pill = lateBadge || routeStatusBadge(r.status, r.status_label);
  const unread = Math.max(0, Number(r.unread_driver_messages||0));
  const isProgress = type === 'progress';
  const context = [r.driver_name, r.vehicle_name].filter(Boolean).map(esc).join(' · ') || 'Autista e mezzo non assegnati';
  const issues = [];
  if(missed) issues.push(`<span class="gf-badge" data-status="danger">${missed} mancat${missed===1?'a':'e'}</span>`);
  if(unread) issues.push(`<span class="gf-badge" data-status="info">${unread} messagg${unread===1?'io':'i'} non lett${unread===1?'o':'i'}</span>`);
  let click = `openDashboardCompletedPage(${r.id})`;
  if(type === 'scheduled') click = `openDashboardScheduledPage(${r.id})`;
  if(type === 'progress') click = `openDashboardInProgressPage(${r.id})`;
  if(type === 'completed') click = `openDashboardCompletedPage(${r.id})`;
  return `<div class="gf-list-item gf-dashboard-route-item" role="button" tabindex="0" onkeydown="if(event.target===this &amp;&amp; (event.key==='Enter' || event.key===' ')){event.preventDefault();this.click()}" onclick="${click}">
    <span class="gf-dashboard-route-icon gf-dashboard-mobile-only" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m7 17 10-10 M7 7h10v10"/></svg></span>
    <div class="gf-list-item__main gf-stack" data-gap="sm">
      <strong>${esc(r.nome||"Giro consegne")}</strong>
      ${isProgress?`
        <small class="gf-muted">${context}</small>
        <div class="gf-progress">
          <div class="gf-progress__top"><span><b>${completed}/${total}</b> completate</span><span>${remaining} da fare</span></div>
          <div class="gf-progress__track" role="img" aria-label="${completed} su ${total} consegne completate"><span class="gf-progress__done" data-gf-width="${gfWidth5(completedPercent)}"></span><span class="gf-progress__miss" data-gf-width="${gfWidth5(missedPercent)}"></span></div>
        </div>
        ${issues.length?`<div class="gf-cluster">${issues.join('')}</div>`:""}
      `:`<small class="gf-muted gf-dashboard-desktop-copy">${meta}</small><small class="gf-muted gf-dashboard-mobile-only">${esc(window.GFDashboardMobile?.routeMeta(r)||'')}</small>`}
    </div>
    <div class="gf-cluster"><span class="gf-dashboard-desktop-copy">${pill}</span><span class="gf-dashboard-mobile-only">${type==='scheduled'&&!lateBadge?'<span class="gf-badge" data-status="warning" aria-label="Programmato">Prog.</span>':pill}</span><span aria-hidden="true">›</span></div>
  </div>`;
}

function gfTimeFromIso(value){
  if(!value) return '';
  try{
    const d = new Date(value);
    if(Number.isNaN(d.getTime())) return String(value).slice(11,16) || value;
    return d.toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'});
  }catch(e){ return String(value || '').slice(11,16); }
}
function gfMinutesFromHHMM(v){
  if(!v || typeof v !== 'string') return null;
  const m = v.match(/(\d{1,2}):(\d{2})/);
  if(!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
function gfRealArrivalDate(d){
  const value = d.arrivo_reale || d.arrived_at || d.completata_il || d.signed_at || '';
  if(!value) return null;
  try{
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }catch(e){ return null; }
}
function gfRealArrival(d, routeDay=''){
  return gfTimeOnRouteDay(d.arrivo_reale || d.arrived_at || d.completata_il || d.signed_at || '', routeDay);
}
// Orario di un istante; se cade in un giorno diverso da quello del giro, con la data (es. «00:18 del 10/11»).
function gfTimeOnRouteDay(value, routeDay=''){
  const time = gfTimeFromIso(value);
  if(!time || !routeDay) return time;
  const d = new Date(value);
  if(Number.isNaN(d.getTime())) return time;
  const day = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  return day === routeDay ? time : `${time} del ${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`;
}
function gfPlannedArrival(d){
  return d.arrivo_stimato || d.arrivo_previsto || '-';
}
function gfPlannedArrivalDates(route, rows){
  const routeDate = route && route.data_giro;
  if(!routeDate) return rows.map(()=>null);
  let dayOffset = 0;
  let previousMinutes = gfMinutesFromHHMM(route.orario_partenza || '');
  return rows.map(d=>{
    const minutes = gfMinutesFromHHMM(gfPlannedArrival(d));
    if(minutes === null) return null;
    // A schedule can legitimately cross midnight: every clock-time wrap
    // advances the planned date instead of resetting the delay calculation.
    if(previousMinutes !== null && minutes < previousMinutes) dayOffset += 1;
    previousMinutes = minutes;
    const planned = new Date(`${routeDate}T00:00:00`);
    if(Number.isNaN(planned.getTime())) return null;
    planned.setDate(planned.getDate() + dayOffset);
    planned.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return planned;
  });
}
function gfDeltaBadge(planned, real){
  if(!(planned instanceof Date) || Number.isNaN(planned.getTime()) ||
     !(real instanceof Date) || Number.isNaN(real.getTime())){
    return '<span class="gf-muted">-</span>';
  }
  const diff = Math.round((real.getTime() - planned.getTime()) / 60000);
  const tone = diff <= 0 ? 'success' : (diff <= 10 ? 'info' : 'danger');
  const label = diff === 0 ? 'In orario' : `${diff > 0 ? '+' : ''}${diff} min`;
  return `<span class="gf-badge" data-status="${tone}">${esc(label)}</span>`;
}
function dashboardRouteSummaryCards(r, rows){
  const completed = rows.filter(x=>x.delivery_status === 'completata').length;
  const missed = rows.filter(x=>x.delivery_status === 'mancata').length;
  const pending = Math.max(rows.length - completed - missed, 0);
  const cell = (label, value, unit='') => `<div class="gf-stat-strip__cell"><span class="gf-stat-strip__label">${label}</span><strong class="gf-stat-strip__value">${value}</strong>${unit?`<small class="gf-stat-strip__unit">${unit}</small>`:''}</div>`;
  return `<div class="gf-stat-strip">
    ${cell('Km previsti', `${esc(r.totale_km == null ? '-' : gfDecimal(r.totale_km))}`, 'km')}
    ${cell('Tempo previsto', `${Math.round(Number(r.totale_minuti||0)) || '-'}`, 'min')}
    ${cell('Consegne', `${completed}/${rows.length}`, `${missed} mancate · ${pending} da fare`)}
    ${cell(esc(gfRouteEnergyMetric(r).label), esc(gfRouteEnergyMetric(r).value))}
    ${cell('Costo stimato', `€ ${esc(r.costo_carburante == null ? '-' : gfDecimal(r.costo_carburante))}`)}
    ${cell('Rientro previsto', esc(r.orario_rientro_stimato || '-'))}
  </div>`;
}
function dashboardStopRowsUnified(r, mode='live'){
  const rows = r.consegne || [];
  if(!rows.length){
    return `<div class="gf-empty"><p>Nessuna fermata collegata a questo giro.</p></div>`;
  }
  const plannedDates = gfPlannedArrivalDates(r, rows);
  return `<div class="gf-table-wrap">
    <table class="gf-table" data-gf-responsive="cards">
      <thead>
        <tr><th scope="col">#</th><th scope="col">Cliente</th><th scope="col">Indirizzo</th><th scope="col">Arrivo previsto</th><th scope="col">Arrivo reale</th><th scope="col">Differenza</th><th scope="col">Scarico</th><th scope="col">Stato</th><th scope="col">Documenti e tracking</th><th scope="col">Note</th></tr>
      </thead>
      <tbody>${gfDepartureRow(r, [['#',''],['Cliente',GF_DEPARTURE_TITLE],['Indirizzo',''],['Arrivo previsto',`<strong>${gfDeparturePlanned(r)}</strong>`],
          ['Arrivo reale', r.started_at ? `${esc(gfTimeOnRouteDay(r.started_at, r.data_giro) || '—')}<br><small class="gf-muted">avvio del giro</small>` : ''],['Differenza',''],['Scarico',''],['Stato',''],['Documenti e tracking',''],['Note','']])}${GFDriverBreaks.table(r,0,10)}
        ${rows.map((d, idx)=>{
          const st = d.delivery_status || d.status || 'in_attesa';
          const note = d.note_operatore || d.note_autista || d.note || '';
          const planned = gfPlannedArrival(d);
          const real = gfRealArrival(d);
          const realDate = gfRealArrivalDate(d);
          return `<tr data-delivery-status="${esc(st)}">
            <td data-label="#"><span class="gf-badge" data-status="neutral">${d.ordine || ''}</span></td>
            <td data-label="Cliente"><strong>${esc(d.cliente_nome || '-')}</strong></td>
            <td data-label="Indirizzo">${esc(d.indirizzo || '-')}</td>
            <td data-label="Arrivo previsto"><strong>${esc(planned)}</strong></td>
            <td data-label="Arrivo reale">${real ? `<strong>${esc(real)}</strong>` : '<span class="gf-muted">-</span>'}</td>
            <td data-label="Differenza">${gfDeltaBadge(plannedDates[idx], realDate)}</td>
            <td data-label="Scarico">${gfUnloadCell(d, true)}</td>
            <td data-label="Stato">${deliveryStatusPill(st)}${d.motivo_mancata?`<br><small class="gf-muted">${esc(gfMissedReason(d.motivo_mancata))}</small>`:''}</td>
            <td data-label="Documenti e tracking">${deliverySignatureAction(d, r.driver_name)} ${trackingButton(d, r)}</td>
            <td data-label="Note">${note ? `<button type="button" class="gf-button" data-variant="ghost" data-size="sm" data-note="${esc(String(note))}" onclick="alert(this.dataset.note)">Note</button>` : '<span class="gf-muted">-</span>'}</td>
          </tr>`+GFDriverBreaks.table(r,idx+1,10);
        }).join('')}
        ${gfReturnRow(r, [['#',''],['Cliente',GF_RETURN_TITLE],['Indirizzo',''],['Arrivo previsto',`<strong>${gfReturnPlanned(r)}</strong>`],
          ['Arrivo reale', gfReturnRealCell(r, true)],
          ['Differenza', gfReturnDelta(r)],['Scarico',''],['Stato',''],['Documenti e tracking',''],['Note','']])}
      </tbody>
    </table>
  </div>`;
}

function dashboardRoutePicker(routes, selectedId, onChangeFn, label){
  return `<label class="gf-field">
    <span class="gf-field__label">${esc(label || 'Seleziona giro')}</span>
    <select class="gf-select" onchange="${onChangeFn}(Number(this.value))">
      ${routes.map(x=>`<option value="${x.id}" ${Number(x.id)===Number(selectedId)?'selected':''}>${esc(x.nome || 'Giro consegne')} · ${esc(x.driver_name || 'Autista non assegnato')}</option>`).join('')}
    </select>
  </label>`;
}

function renderDashboardInProgressSubpage(routes, selectedRoute){
  // Il controllo dei giri in corso è disegnato da in-progress-reference.js con le API esistenti.
  window.GFInProgressReference?.render(routes,selectedRoute);
}


function renderUnifiedRouteView(r, targetId='historyResult', context='history'){
  const target = document.getElementById(targetId);
  if(!target) return;
  const rows = r.consegne || [];
  const status = r.status || 'programmato';
  const statusLabel = r.status_label || ({programmato:'Programmato', in_corso:'In corso', completato:'Completato', bozza:'Bozza'}[status] || 'Giro');
  target.innerHTML = `<section class="gf-panel" aria-label="${esc(r.nome || 'Giro consegne')}">
    <header class="gf-panel__header">
      <div><h2 class="gf-panel__title">${esc(r.nome || 'Giro consegne')}</h2><p class="gf-muted">Schermata giro unificata · ${esc(statusLabel)} · ${esc(r.data_giro || '-')}</p></div>
      <div class="gf-cluster">
        ${routeStatusBadge(status, statusLabel)}
        ${r.google_maps_url ? `<a class="gf-button" data-variant="primary" target="_blank" rel="noopener" href="${esc(r.google_maps_url)}">Apri Maps</a>` : ''}
      </div>
    </header>
    <div class="gf-panel__body gf-stack">
      <dl class="gf-details">
        <div class="gf-details__item"><dt>Autista</dt><dd>${esc(r.driver_name || 'Non assegnato')}</dd></div>
        <div class="gf-details__item"><dt>Mezzo</dt><dd>${esc(r.vehicle_name || '-')}</dd></div>
        <div class="gf-details__item"><dt>Partenza prevista</dt><dd>${esc(r.orario_partenza || '-')}</dd></div>
        <div class="gf-details__item"><dt>Partenza reale</dt><dd>${gfTimeFromIso(r.started_at) || '-'}</dd></div>
        <div class="gf-details__item"><dt>Rientro previsto</dt><dd>${esc(r.orario_rientro_stimato || '-')}</dd></div>
        <div class="gf-details__item"><dt>Rientro reale</dt><dd>${gfTimeFromIso(gfReturnReal(r)) || '-'}</dd></div>
      </dl>
      ${dashboardRouteSummaryCards(r, rows)}
      <div><h3 class="gf-subtitle">Fermate del giro</h3><p class="gf-muted">Confronto tra orario previsto dal software e orario reale registrato dall'autista.</p></div>
    </div>
    ${dashboardStopRowsUnified(r, context)}
  </section>`;
}

async function openDashboardInProgressPage(routeId=null){
  dashboardInProgressSelectedId = routeId || dashboardInProgressSelectedId;
  showTab('dashboard-in-progress');
  await loadDashboardInProgressPage(routeId);
}

async function loadDashboardInProgressPage(routeId=null){
  const page = document.getElementById('dashboardInProgressPage');
  if(page) page.innerHTML = `<div class="gf-loading" role="status"><strong>Caricamento giri in corso...</strong><p>Sto recuperando avanzamento, fermate e chat.</p></div>`;
  try{
    const rows = await api('/api/routes/operativi');
    const progress = rows.filter(r=>r.status==='in_corso');
    const selectedId = routeId || dashboardInProgressSelectedId || (progress[0] && progress[0].id);
    let selected = progress.find(r=>Number(r.id)===Number(selectedId)) || progress[0] || null;
    if(selected) selected = await api(`/api/routes/${selected.id}`);
    renderDashboardInProgressSubpage(progress, selected);
    await loadDashboardHome();
  }catch(e){
    if(page) page.innerHTML = `<div class="gf-alert" data-status="danger"><div class="gf-alert__body"><strong class="gf-alert__title">Errore</strong><p>${esc(e.message)}</p></div></div>`;
  }
}

async function openDashboardScheduledPage(routeId=null){
  dashboardScheduledSelectedId = routeId || dashboardScheduledSelectedId;
  showTab('dashboard-scheduled');
  await loadDashboardScheduledPage(routeId);
}

// Settimana a 7 card in alto, tabella dei giri del giorno scelto e dettaglio del giro nel pannello laterale.
let dashboardScheduledRoutes = [];
let dashboardScheduledDay = null;
const DASH_SCHEDULED_DAY_NAMES = ['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
const DASH_SCHEDULED_MONTHS = ['gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'];

async function loadDashboardScheduledPage(routeId=null){
  const page = document.getElementById('dashboardScheduledPage');
  if(page) page.innerHTML = `<div class="gf-loading" role="status"><strong>Caricamento giri programmati...</strong><p>Sto recuperando i giri non ancora avviati.</p></div>`;
  try{
    const rows = await api('/api/routes/operativi?include_cancelled=true');
    // I giri annullati restano visibili nel loro giorno, in rosso sbiadito.
    const scheduled = rows.filter(r=>r.status==='programmato' || r.status==='annullato');
    // Il dettaglio si apre solo quando è richiesto un giro preciso (Dashboard, aggiornamento ETA).
    const wanted = routeId ? scheduled.find(r=>Number(r.id)===Number(routeId)) : null;
    const selected = wanted ? await api(`/api/routes/${wanted.id}`) : null;
    renderDashboardScheduledSubpage(scheduled, selected);
  }catch(e){ if(page) page.innerHTML = `<div class="gf-alert" data-status="danger"><div class="gf-alert__body"><strong class="gf-alert__title">Errore</strong><p>${esc(e.message)}</p></div></div>`; }
}

function dashScheduledDate(iso){ const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? null : d; }
function dashScheduledIso(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function dashScheduledAddDays(iso, days){ const d = dashScheduledDate(iso); d.setDate(d.getDate()+days); return dashScheduledIso(d); }
function dashScheduledMonday(iso){ const d = dashScheduledDate(iso); return dashScheduledAddDays(iso, -((d.getDay()+6)%7)); }
function dashScheduledDayLabel(iso){ const d = dashScheduledDate(iso); return `${DASH_SCHEDULED_DAY_NAMES[d.getDay()]} ${d.getDate()} ${DASH_SCHEDULED_MONTHS[d.getMonth()]}`; }
function dashScheduledMinutes(value){ const m = Math.round(Number(value||0)); return m >= 60 ? `${Math.floor(m/60)} h ${String(m%60).padStart(2,'0')} min` : `${m} min`; }
function dashScheduledMoney(value){ return value === null || value === undefined || value === '' ? '-' : '€ '+Number(value).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2}); }
function dashScheduledRoutesOf(iso){ return dashboardScheduledRoutes.filter(r=>r.data_giro===iso).sort((a,b)=>String(a.orario_partenza||'').localeCompare(String(b.orario_partenza||''))); }
function dashScheduledCancelled(r){ return r.status === 'annullato'; }
// Giro programmato non avviato in orario (services/late_start.py): stato, ritardo e badge.
// opts.short: senza i minuti (riquadri della settimana, dove il testo lungo allunga le colonne).
function gfLateStartBadge(r, opts = {}){
  const late = r && r.late_start;
  if(!late) return '';
  const tone = late.state === 'in_ritardo' ? 'warning' : 'danger';
  const delay = !opts.short && late.state !== 'non_avviato' && late.delay_min > 0 ? ` · +${Number(late.delay_min)} min` : '';
  return `<span class="gf-badge" data-status="${tone}" data-dot data-late-start="${esc(late.state)}">${esc(late.label)}${delay}</span>`;
}
// Avviso nel dettaglio del giro con le scelte dell'ufficio.
function gfLateStartAlert(r){
  const late = r && r.late_start;
  if(!late) return '';
  const id = Number(r.id);
  const reasons = (late.problems || []).map(p=>`<li>${esc(p)}</li>`).join('');
  const text = late.state === 'non_avviato'
    ? 'Il giro era previsto per un giorno passato e non è mai partito. Riprogrammalo con una nuova data o annullalo: gli ordini tornano da pianificare.'
    : late.state === 'in_ritardo'
      ? `La partenza prevista è superata di ${Number(late.delay_min)} minuti. Partendo adesso fasce, turno e pause reggono ancora: l’autista può avviare, gli orari si aggiornano.`
      : `La partenza prevista è superata di ${Number(late.delay_min)} minuti: l’autista non può avviare da solo. Sposta la partenza ad adesso (gli orari si ricalcolano e i ritardi restano segnalati), riprogramma il giro o annullalo.`;
  const departNow = late.state !== 'non_avviato'
    ? `<button type="button" class="gf-button" data-variant="primary" data-size="sm" data-late-depart onclick="departScheduledRouteNow(${id})">Sposta la partenza ad adesso</button>` : '';
  return `<div class="gf-alert" data-status="${late.state === 'in_ritardo' ? 'warning' : 'danger'}" role="status" data-late-start-alert><div class="gf-alert__body gf-stack" data-gap="sm">
    <strong class="gf-alert__title">${esc(late.label)}</strong><p class="gf-alert__text">${text}</p>${reasons ? `<ul>${reasons}</ul>` : ''}
    <div class="gf-cluster">${departNow}<button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="openProgrammedRouteForEdit(${id}, true)">Riprogramma</button><button type="button" class="gf-button" data-variant="danger" data-size="sm" onclick="cancelScheduledRoute(${id})">Annulla giro</button></div>
  </div></div>`;
}
// «Sposta la partenza ad adesso»: nuova partenza, orari ricalcolati, l'autista può avviare.
async function departScheduledRouteNow(routeId){
  const route = dashboardScheduledRoutes.find(r=>Number(r.id)===Number(routeId)) || {};
  const problems = route.late_start?.problems || [];
  if(!confirm(`Spostare la partenza ad adesso?\n\nGli orari di arrivo si ricalcolano dalla nuova partenza.${problems.length ? '\nRestano questi problemi:\n- '+problems.join('\n- ') : ''}`)) return;
  try{
    await api(`/api/routes/${Number(routeId)}/depart-now`, {method:"POST", body:"{}"});
    toast("Partenza spostata: l’autista può avviare il giro.");
    await loadDashboardScheduledPage(routeId);
    Promise.allSettled([loadDashboardHome()]);
  }catch(e){ alert(e.message || "Non è stato possibile spostare la partenza."); }
}

// Settimana dei giri, condivisa da Giri programmati e Storico (nuovo aspetto del 4 novembre 2026):
// il colore segue il giorno scelto (aria-pressed); oggi ha solo il numero in rosso (aria-current="date");
// ogni giro mostra orario, autista, mezzo e fermate; «Mostra di più» in fondo apre la tabella del giorno;
// gli annullati restano nella tabella sotto (badge rosso solo se il giorno ha soltanto annullati).
const DASH_WEEK_SHORT_DAYS = ['Dom','Lun','Mar','Mer','Gio','Ven','Sab'];
// «S. Siviglia»: nella colonna stretta basta l'iniziale del nome.
function dashWeekShortName(name){
  const [first, ...rest] = String(name || '').trim().split(/\s+/);
  return !first ? 'Non assegnato' : rest.length ? `${first[0]}. ${rest.join(' ')}` : first;
}
// «Pianifica giro» nei giorni vuoti da oggi in poi (Giri programmati e Storico).
const DASH_WEEK_PLAN_BUTTON = '<button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="openPlanningSelection()">Pianifica giro</button>';
const DASH_WEEK_EMPTY_ICON = '<span class="gf-empty__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M16 3v4 M8 3v4 M4 11h16"/></svg></span>';
function dashScheduledVehicle(r){ return String(r.vehicle_name || '').split(' · ').filter(Boolean); }
// Una colonna della settimana. opts: selected, limit, onSelect, onOpen(r), onMore, empty (HTML extra
// nel giorno vuoto, es. «Pianifica giro»), emptyText.
function dashWeekColumn(iso, routes, opts){
  const list = routes.filter(r=>r.status !== 'annullato'), cancelled = routes.length - list.length;
  const d = dashScheduledDate(iso), count = `${list.length} ${list.length===1?'giro':'giri'}`;
  const badge = list.length
    ? `<span class="gf-badge" data-status="${opts.selected ? 'info' : 'neutral'}">${count}</span>`
    : cancelled ? `<span class="gf-badge" data-status="danger">${cancelled} annull.</span>` : '';
  const isToday = iso===todayIso();
  const label = `${dashScheduledDayLabel(iso)}${isToday?' · oggi':''}${list.length?` · ${count}`:''}${cancelled?` · ${cancelled} ${cancelled===1?'annullato':'annullati'}`:''}`;
  const head = `<button type="button" class="gf-day-head" aria-pressed="${!!opts.selected}"${isToday?' aria-current="date"':''} aria-label="${esc(label)}" onclick="${opts.onSelect}"><span class="gf-day-head__weekday">${DASH_WEEK_SHORT_DAYS[d.getDay()]}</span><span class="gf-day-head__number">${d.getDate()}</span>${badge}</button>`;
  const item = r=>{
    const stops = Number(r.consegne_count||0), vehicle = dashScheduledVehicle(r)[0] || 'Mezzo non indicato';
    const stopsText = `${stops} ${stops===1?'fermata':'fermate'}`;
    const title = `${r.orario_partenza || '-'} · ${r.driver_name || 'Non assegnato'} · ${vehicle} · ${stopsText}`;
    return `<button type="button" class="gf-list-item" aria-label="${esc(title)}" title="${esc(title)}" onclick="${opts.onOpen(r)}"><span class="gf-list-item__main"><strong>${esc(r.orario_partenza || '-')} · ${esc(dashWeekShortName(r.driver_name))}</strong><small>${esc(vehicle)}</small><small>${stopsText}</small>${gfLateStartBadge(r, {short:true})}</span></button>`;
  };
  const body = list.length
    ? list.slice(0, opts.limit).map(item).join('')
    : `<div class="gf-empty">${DASH_WEEK_EMPTY_ICON}<p>${esc(opts.emptyText || 'Nessun giro')}</p>${opts.empty || ''}</div>`;
  const footer = list.length
    ? `<footer class="gf-panel__footer"><button type="button" class="gf-button" data-variant="link" data-size="sm"${opts.moreControls ? ` aria-controls="${opts.moreControls}"` : ''} onclick="${opts.onMore}">Mostra di più</button></footer>`
    : '';
  const weekend = d.getDay()===0 || d.getDay()===6 ? ' data-day="weekend"' : '';
  return `<section class="gf-panel"${weekend} aria-label="${esc(dashScheduledDayLabel(iso))}">
      <header class="gf-panel__header">${head}</header>
      <div class="gf-list">${body}</div>${footer}
    </section>`;
}

function selectDashboardScheduledDay(iso){
  dashboardScheduledDay = iso;
  renderDashboardScheduledSubpage(dashboardScheduledRoutes, null);
}
// Come nello Storico: "Mostra altri" apre la tabella del giorno, sotto, con tutti i giri.
function showAllDashboardScheduledDay(iso){
  selectDashboardScheduledDay(iso);
  document.getElementById("scheduledDayTitle")?.closest("section")?.scrollIntoView({behavior:"smooth", block:"start"});
}
// Giri programmati mostra solo dalla settimana in corso in poi: i giorni passati sono nello Storico.
function shiftDashboardScheduledWeek(weeks){
  const base = dashScheduledMonday(dashboardScheduledDay || todayIso());
  const target = weeks ? dashScheduledAddDays(base, weeks*7) : todayIso();
  selectDashboardScheduledDay(target < dashScheduledMonday(todayIso()) ? todayIso() : target);
}
async function openDashboardScheduledRoute(routeId){
  dashboardScheduledSelectedId = routeId;
  try{ renderDashboardScheduledSubpage(dashboardScheduledRoutes, await api(`/api/routes/${routeId}`)); }
  catch(e){ toast(e.message); }
}
// Annulla un giro programmato: resta visibile nella settimana come annullato.
async function cancelScheduledRoute(routeId){
  const route = dashboardScheduledRoutes.find(r=>Number(r.id)===Number(routeId)) || {};
  const day = route.data_giro ? dashScheduledDayLabel(route.data_giro).toLowerCase() : 'questa data';
  const who = route.driver_name ? ` di ${route.driver_name}` : '';
  if(!confirm(`Annullare il giro di ${day}${who}?\n\nGli ordini collegati torneranno da pianificare e il giro sparirà dall'app dell'autista. L'operazione non si può annullare.`)) return;
  try{
    await api(`/api/routes/${Number(routeId)}/cancel`, {method:"POST", body:"{}"});
    toast("Giro annullato. Resta visibile nei giri programmati come annullato.");
    await loadDashboardScheduledPage(routeId);
    Promise.allSettled([loadDashboardHome(), refreshResourceAvailability()]);
  }catch(e){ alert(e.message || "Errore durante l'annullamento del giro."); }
}
function closeDashboardScheduledRoute(){
  dashboardScheduledSelectedId = null;
  window.GiroFacileDashboardMap?.reset();
  renderDashboardScheduledSubpage(dashboardScheduledRoutes, null);
  if(typeof syncWorkspaceTopbar === 'function') syncWorkspaceTopbar('dashboard-scheduled');
}

const DASH_SCHEDULED_WEEK_LIMIT = 3;
// Avatar dell'autista con un colore fisso per nome (stessi toni di Giri in corso).
function dashScheduledAvatar(name){
  const text = String(name || '').trim();
  const initials = text.split(/\s+/).slice(0,2).map(v=>v[0]?.toUpperCase()||'').join('') || '—';
  let hash = 0; for(const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) % 9973;
  return `<span class="gf-avatar" data-tone="${hash % 6 + 1}" aria-hidden="true">${esc(initials)}</span>`;
}
function dashboardScheduledWeekHtml(){
  if(!dashboardScheduledDay || dashboardScheduledDay < dashScheduledMonday(todayIso())) dashboardScheduledDay = todayIso();
  const monday = dashScheduledMonday(dashboardScheduledDay);
  const firstWeek = monday <= dashScheduledMonday(todayIso());
  const days = Array.from({length:7},(_,i)=>dashScheduledAddDays(monday,i));
  const first = dashScheduledDate(days[0]), last = dashScheduledDate(days[6]);
  const range = first.getMonth()===last.getMonth()
    ? `${first.getDate()} – ${last.getDate()} ${DASH_SCHEDULED_MONTHS[last.getMonth()]} ${last.getFullYear()}`
    : `${first.getDate()} ${DASH_SCHEDULED_MONTHS[first.getMonth()]} – ${last.getDate()} ${DASH_SCHEDULED_MONTHS[last.getMonth()]} ${last.getFullYear()}`;
  const today = todayIso();
  const cards = days.map(iso=>dashWeekColumn(iso, dashScheduledRoutesOf(iso), {
    selected: iso===dashboardScheduledDay, limit: DASH_SCHEDULED_WEEK_LIMIT,
    onSelect: `selectDashboardScheduledDay('${iso}')`,
    onOpen: r=>`openDashboardScheduledRoute(${Number(r.id)})`,
    onMore: `showAllDashboardScheduledDay('${iso}')`,
    // «Pianifica giro» solo nei giorni vuoti da oggi in poi.
    empty: iso >= today ? DASH_WEEK_PLAN_BUTTON : ''
  })).join('');
  // Riepilogo della settimana sotto il titolo, in grigio.
  const weekRoutes = dashboardScheduledRoutes.filter(r=>days.includes(r.data_giro));
  const weekActive = weekRoutes.filter(r=>!dashScheduledCancelled(r));
  const weekCancelled = weekRoutes.length - weekActive.length;
  const weekDrivers = new Set(weekActive.map(r=>r.driver_name).filter(Boolean)).size;
  const summary = [
    `${weekActive.length} ${weekActive.length===1?'giro programmato':'giri programmati'}`,
    weekCancelled ? `${weekCancelled} ${weekCancelled===1?'annullato':'annullati'}` : '',
    weekDrivers ? `${weekDrivers} ${weekDrivers===1?'autista':'autisti'}` : ''
  ].filter(Boolean).join(' · ');
  return `<section class="gf-stack" aria-labelledby="scheduledWeekTitle">
    <div class="gf-cluster" data-justify="between"><div><h2 class="gf-title" id="scheduledWeekTitle">Settimana ${esc(range)}</h2><p class="gf-muted">${esc(summary)}</p></div>
      <div class="gf-cluster"><button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="shiftDashboardScheduledWeek(-1)"${firstWeek ? ' disabled title="Le settimane passate sono nello Storico"' : ''}>‹ Precedente</button><button type="button" class="gf-button" data-variant="ghost" data-size="sm" onclick="shiftDashboardScheduledWeek(0)">Oggi</button><button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="shiftDashboardScheduledWeek(1)">Successiva ›</button></div>
    </div>
    <div class="gf-grid" data-cols="7">${cards}</div>
  </section>`;
}

function dashboardScheduledDayHtml(){
  const list = dashScheduledRoutesOf(dashboardScheduledDay);
  const active = list.filter(r=>!dashScheduledCancelled(r));
  const cancelled = list.length - active.length;
  const stops = active.reduce((sum,r)=>sum+Number(r.consegne_count||0),0);
  const meta = [
    active.length ? `${active.length} ${active.length===1?'giro programmato':'giri programmati'} · ${stops} ${stops===1?'fermata':'fermate'}` : '',
    cancelled ? `${cancelled} ${cancelled===1?'annullato':'annullati'}` : ''
  ].filter(Boolean).join(' · ');
  const rowHtml = r=>{
    const vehicleParts = dashScheduledVehicle(r);
    const count = Number(r.consegne_count||0);
    const time = `${esc(r.orario_partenza || '-')} – ${esc(r.rientro_stimato_aggiornato || r.orario_rientro_stimato || '-')}`;
    // Giro annullato: stessi dati degli altri, riga rossa sbiadita e «Annullato» in fondo.
    const cancelled = dashScheduledCancelled(r);
    return `<tr${cancelled ? ' data-status="danger"' : ''}>
      <td data-label="Orario"><strong>${time}</strong></td>
      <td data-label="Autista"><div class="gf-cluster">${dashScheduledAvatar(r.driver_name || 'Non assegnato')}<span>${esc(r.driver_name || 'Non assegnato')}</span></div></td>
      <td data-label="Mezzo"><span class="gf-list-item__main"><strong>${esc(vehicleParts[0] || '-')}</strong>${vehicleParts.length>1?`<small>${esc(vehicleParts.slice(1).join(' · '))}</small>`:''}</span></td>
      <td data-label="Fermate">${count}</td>
      <td data-label="Km previsti">${esc(gfKm(r.totale_km))}</td>
      <td data-label="Guida">${dashScheduledMinutes(r.totale_minuti)}</td>
      <td data-label="Costo stimato">${dashScheduledMoney(r.costo_carburante)}</td>
      <td data-label="Azioni"><div class="gf-cluster">${cancelled ? '<span class="gf-badge" data-status="danger">Annullato</span>' : gfLateStartBadge(r)}<button type="button" class="gf-button" data-variant="secondary" data-size="sm" onclick="openDashboardScheduledRoute(${Number(r.id)})">Apri giro</button></div></td>
    </tr>`;
  };
  const body = list.length
    ? `<div class="gf-table-wrap"><table class="gf-table" data-gf-responsive="cards">
        <thead><tr><th scope="col">Orario</th><th scope="col">Autista</th><th scope="col">Mezzo</th><th scope="col">Fermate</th><th scope="col">Km previsti</th><th scope="col">Guida</th><th scope="col">Costo stimato</th><th scope="col"><span class="gf-muted">Azioni</span></th></tr></thead>
        <tbody>${list.map(rowHtml).join('')}</tbody>
      </table></div>`
    : `<div class="gf-empty">${DASH_WEEK_EMPTY_ICON}<h3 class="gf-subtitle">Nessun giro programmato</h3><p>In questa giornata non ci sono giri assegnati.</p><button type="button" class="gf-button" data-variant="secondary" onclick="openPlanningSelection()">Pianifica un giro</button></div>`;
  return `<section class="gf-panel" aria-labelledby="scheduledDayTitle">
    <header class="gf-panel__header"><h2 class="gf-panel__title" id="scheduledDayTitle">${esc(dashScheduledDayLabel(dashboardScheduledDay))}${dashboardScheduledDay===todayIso()?' <span class="gf-badge" data-status="neutral">Oggi</span>':''}</h2><span class="gf-panel__meta">${esc(meta)}</span></header>
    ${body}
  </section>`;
}

function dashboardScheduledStopsHtml(r, autoHeight=true){
  const rows = r.consegne || [];
  if(!rows.length) return `<div class="gf-empty"><p>Nessuna fermata collegata a questo giro.</p></div>`;
  const breaks = after => GFDriverBreaks.cards(r, after, 'li');
  return `<ol class="gf-stop-list"${autoHeight ? ' data-height="auto"' : ''} aria-label="Fermate del giro">${breaks(0)}${rows.map((d, idx)=>{
    const note = d.note_operatore || d.note_autista || d.note || '';
    return `<li class="gf-stop"><span class="gf-stop__number">${esc(d.ordine || idx+1)}</span>
      <span class="gf-stop__main"><span class="gf-stop__name">${esc(d.cliente_nome || '-')}</span>
        <span class="gf-stop__meta">${esc(d.indirizzo || '-')}${d.ztl?' <span class="gf-badge" data-kind="ztl">ZTL</span>':''}${d.pedestrian_area?' <span class="gf-badge" data-status="warning">Area pedonale</span>':''}${d.sponda?' <span class="gf-badge" data-kind="tail-lift">Sponda</span>':''}</span>
        <span class="gf-stop__meta">${deliverySignatureAction(d, r.driver_name)} ${trackingButton(d, r)}${note ? ` <button type="button" class="gf-button" data-variant="ghost" data-size="sm" data-note="${esc(String(note))}" onclick="alert(this.dataset.note)">Note</button>` : ''}</span>
      </span><span class="gf-stop__time">${esc(gfPlannedArrival(d))}</span></li>${breaks(idx+1)}`;
  }).join('')}</ol>`;
}

/* Dettaglio giro a pagina intera (Giri programmati e Storico): barra numeri con icone come la
   Dashboard, mappa stradale salvata con fermate a fianco e tabella completa apribile. */
const GF_STAT_ICONS = {
  home:'M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6',
  clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  toll:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M15 8.8a4 4 0 1 0 0 6.4 M7.5 11h6 M7.5 13h6',
  route:'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M8 17h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6',
  pin:'M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z M12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  euro:'M17 6.5A7 7 0 1 0 17 17.5 M4 10h10 M4 14h10',
  check:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M8 12.2l2.8 2.8 5.2-5.6'
};
// kind "text": valori lunghi (es. un intervallo orario) che possono andare a capo.
function gfStatCell(icon, tone, label, value, unit, kind='', size=''){
  return `<div class="gf-stat-strip__cell"${size ? ` data-size="${size}"` : ''}><span class="gf-stat-strip__icon" data-tone="${tone}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${GF_STAT_ICONS[icon]}"/></svg></span><span class="gf-stat-strip__label">${esc(label)}</span><strong class="gf-stat-strip__value"${kind ? ` data-kind="${kind}"` : ''}>${esc(value)}</strong><small class="gf-stat-strip__unit">${esc(unit||'')}</small></div>`;
}
// Voce con dettaglio: scritta piccola accanto al numero e una riga in più sotto.
function gfStatCellDetail(icon, tone, label, value, aside, note){
  return `<div class="gf-stat-strip__cell"><span class="gf-stat-strip__icon" data-tone="${tone}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${GF_STAT_ICONS[icon]}"/></svg></span><span class="gf-stat-strip__label">${esc(label)}</span><strong class="gf-stat-strip__value">${esc(value)}${aside ? `<small class="gf-stat-strip__aside">${esc(aside)}</small>` : ''}</strong>${note ? `<small class="gf-stat-strip__note">${note}</small>` : ''}</div>`;
}
// Dettaglio dei costi accanto alla mappa: carburante o energia, pedaggi se presenti, totale.
function gfRouteCostsHtml(route){
  const energy = gfRouteEnergyMetric(route);
  const toll = Number(route.toll_estimated_eur) > 0 ? Number(route.toll_estimated_eur) : 0;
  const fuel = route.costo_carburante;
  const total = route.costo_totale ?? (fuel == null ? null : Number(fuel) + toll);
  const row = (label, value) => `<div class="gf-details__item"><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<div class="gf-panel__body gf-stack" data-gap="sm" data-route-costs><h4 class="gf-subtitle">Costo operativo</h4><dl class="gf-details" data-layout="rows">
    ${row(esc(`${energy.electric ? 'Energia' : 'Carburante'} · ${energy.value}`), esc(dashScheduledMoney(fuel)))}
    ${toll ? row('Pedaggi', esc(dashScheduledMoney(toll))) : ''}
    ${row('<strong>Totale</strong>', `<strong>${esc(dashScheduledMoney(total))}</strong>`)}
  </dl></div>`;
}
function gfToggleArea(button){
  const area = document.getElementById(button.getAttribute('aria-controls'));
  const open = button.getAttribute('aria-expanded') !== 'true';
  if(area) area.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.textContent = open ? 'Nascondi tabella' : 'Mostra tabella';
}
function gfRouteLoad(rows){
  const colli = rows.reduce((s,d)=>s+(parseInt(d.colli)||0),0), kg = rows.reduce((s,d)=>s+(parseFloat(d.peso_kg)||0),0);
  return `${gfCount(colli,'collo','colli')} · ${gfDecimal(kg)} kg`;
}
// Mappa stradale salvata del giro, con lo stesso modulo della Dashboard (nessun ricalcolo).
function gfDrawRouteMap(route, container){
  const element = container?.querySelector('[data-route-map]');
  if(element && route?.id) window.GiroFacileDashboardMap?.render(route.id, route.consegne || [], element);
}
// Intestazione del dettaglio: il pulsante "indietro" resta quello unico della barra in alto.
function gfRouteDetailHeader(kicker, title, badge){
  return `<div class="gf-cluster" data-justify="between">
    <div><p class="gf-kicker">${esc(kicker)}</p><h2 class="gf-title">${esc(title)}</h2></div>
    ${badge}
  </div>`;
}
// Con un giro aperto la freccia della barra in alto torna all'elenco; chiudendolo si ripristina.
function gfRouteDetailBack(label, go){
  const back = document.getElementById('workspaceTopbarBack');
  if(!back) return;
  back.hidden = false;
  back.onclick = go;
  back.setAttribute('aria-label', label);
  back.title = label;
  document.body?.classList.add('gf-has-topbar-back');
}

// Avvisi accanto alla mappa: solo informazioni utili prima della partenza, senza confronti con il mezzo.
// ZTL, area pedonale e sponda elencano i clienti interessati; i colli sono il totale del giro.
const GF_NOTICE_ICONS = {
  ztl:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M5.6 5.6l12.8 12.8',
  walk:'M13 4a2 2 0 1 0 0-.01 M9 21l2-7 3 3v5 M7 12l3-4 4 2 3 3',
  lift:'M2 6h11v10H2z M13 9h5l3 3v4h-8z M15 19h7',
  box:'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10'
};
// Minuti di scarico previsti per la fermata; nello storico anche quelli reali registrati dall'autista.
function gfUnloadCell(d, withReal=false){
  const planned = Math.round(Number(d.tempo_scarico_min) || 0);
  const real = withReal && d.tempo_scarico_effettivo != null ? Math.round(Number(d.tempo_scarico_effettivo)) : null;
  return `${planned} min${real != null ? `<br><small class="gf-muted">reale ${real} min</small>` : ''}`;
}
// Ultima riga delle tabelle fermate: il rientro al deposito, dopo eventuali pause del turno.
// cells: colonne della tabella, in ordine, con il contenuto per il rientro ('' = vuota).
function gfReturnRow(r, cells){
  if(!r || !r.rientro_deposito || !(r.consegne || []).length) return '';
  return gfDepotRow('data-route-return', cells, 'M21 12H9 M13 8l-4 4 4 4 M7 4H4v16h3');
}
// Prima riga delle tabelle fermate: la partenza dal deposito, prima di eventuali pause iniziali.
function gfDepartureRow(r, cells){
  if(!r || !(r.consegne || []).length) return '';
  return gfDepotRow('data-route-departure', cells, 'M3 12h12 M11 8l4 4-4 4 M17 4h3v16h-3');
}
// icon: freccia che esce dal deposito (partenza) o rientra (rientro), nel cerchio della colonna «#».
function gfDepotRow(attr, cells, icon){
  // Le colonne vuote in fondo diventano una sola cella: su telefono la scheda non mostra etichette vuote.
  let last = cells.length - 1;
  while(last > 0 && !cells[last][1]) last--;
  const filled = cells.slice(0, last + 1).map(([label, html], i) => html
    ? `<td data-label="${esc(label)}">${html}</td>`
    : i === 0 && icon ? `<td aria-hidden="true"><span class="gf-stop__number"><svg class="gf-icon" viewBox="0 0 24 24"><path d="${icon}"/></svg></span></td>`
    : '<td aria-hidden="true"></td>').join('');
  const rest = cells.length - 1 - last;
  return `<tr ${attr}>${filled}${rest ? `<td colspan="${rest}" aria-hidden="true"></td>` : ''}</tr>`;
}
function gfDeparturePlanned(r){ return esc(r.orario_partenza || '-'); }
const GF_DEPARTURE_TITLE = '<strong>Partenza dal deposito</strong><br><small class="gf-muted">Inizio del giro</small>';
// Giro chiuso: «previsto» è il piano originale; durante il giro è la stima aggiornata.
function gfReturnPlanned(r){ return esc((r.completed_at ? r.orario_rientro_stimato : r.rientro_stimato_aggiornato) || r.orario_rientro_stimato || '-'); }
// Rientro reale stimato dal server (ultima consegna + tragitto al deposito); in mancanza, la chiusura del giro.
function gfReturnReal(r){ return r.rientro_reale || r.completed_at || ''; }
function gfReturnRealCell(r, strong=false){
  const value = gfReturnReal(r);
  if(!value) return '';
  const time = esc(gfTimeOnRouteDay(value, r.data_giro) || '—');
  // Il rientro stimato si mostra da solo; la nota resta solo quando è la chiusura del giro.
  const cell = strong ? `<strong>${time}</strong>` : time;
  return r.rientro_reale ? cell : `${cell}<br><small class="gf-muted">chiusura del giro</small>`;
}
function gfReturnPlannedDate(r){
  const minutes = gfMinutesFromHHMM(r.orario_rientro_stimato || ''), start = gfMinutesFromHHMM(r.orario_partenza || '');
  if(minutes === null || !r.data_giro) return null;
  const date = new Date(`${r.data_giro}T00:00:00`);
  date.setMinutes(minutes + (start !== null && minutes < start ? 1440 : 0));
  return date;
}
function gfReturnDelta(r){ const real = gfReturnReal(r); return real ? gfDeltaBadge(gfReturnPlannedDate(r), new Date(real)) : ''; }
const GF_RETURN_TITLE = '<strong>Rientro al deposito</strong><br><small class="gf-muted">Fine del giro</small>';

function gfRouteNoticesHtml(rows){
  const names = list => [...new Set(list.map(d=>d.cliente_nome || 'Cliente senza nome'))];
  const item = (icon, tone, title, text) => `<div class="gf-list-item"><span class="gf-stat-strip__icon" data-tone="${tone}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${GF_NOTICE_ICONS[icon]}"/></svg></span><span class="gf-list-item__main"><strong>${esc(title)}</strong>${text ? `<small>${esc(text)}</small>` : ''}</span></div>`;
  const clients = (list, icon, tone, where) => {
    const found = names(list);
    return found.length ? item(icon, tone, `${gfCount(found.length,'cliente','clienti')} ${typeof where==='function' ? where(found.length) : where}`, found.join(' · ')) : '';
  };
  const colli = rows.reduce((sum,d)=>sum+(parseInt(d.colli)||0),0);
  return `<div class="gf-panel__body"><h4 class="gf-subtitle">Prima della partenza</h4></div>
    <div class="gf-list" data-route-notices aria-label="Avvisi del giro">
      ${clients(rows.filter(d=>d.ztl), 'ztl', '5', 'in zona ZTL')}
      ${clients(rows.filter(d=>d.pedestrian_area), 'walk', '4', 'in area pedonale')}
      ${clients(rows.filter(d=>d.sponda), 'lift', '2', n=>n===1 ? 'richiede la sponda' : 'richiedono la sponda')}
      ${item('box', '3', `${gfCount(colli,'collo','colli')} in totale per questo giro`, '')}
    </div>`;
}

function dashboardScheduledDetailHtml(r){
  const rows = r.consegne || [];
  const cancelled = r.status === 'annullato';
  const energy = gfRouteEnergyMetric(r);
  const day = r.data_giro ? dashScheduledDayLabel(r.data_giro).toLowerCase() : '-';
  const total = r.costo_totale ?? r.costo_carburante;
  const tableRows = rows.map((d, idx)=>{
    const note = d.note_operatore || d.note_autista || d.note || '';
    return `<tr>
      <td data-label="#">${esc(d.ordine || idx+1)}</td>
      <td data-label="Cliente"><strong>${esc(d.cliente_nome || '-')}</strong><br><small class="gf-muted">${esc(d.indirizzo || '-')}</small></td>
      <td data-label="Arrivo previsto">${esc(gfPlannedArrival(d))}${Number(d.attesa_min)>0?`<br><span class="gf-badge" data-status="warning">Attesa ${Math.round(Number(d.attesa_min))} min</span>`:''}</td>
      <td data-label="Scarico">${gfUnloadCell(d)}</td>
      <td data-label="Finestra">${deliveryWindowLabel(d)}</td>
      <td data-label="Carico">${gfCount(parseInt(d.colli)||0,'collo','colli')} · ${gfDecimal(parseFloat(d.peso_kg)||0)} kg</td>
      <td data-label="Requisiti">${deliveryRequirementBadges(d) || '<span class="gf-muted">—</span>'}</td>
      <td data-label="Tracking e note"><div class="gf-cluster">${trackingButton(d, r)}${note ? `<button type="button" class="gf-button" data-variant="ghost" data-size="sm" data-note="${esc(String(note))}" onclick="alert(this.dataset.note)">Note</button>` : ''}</div></td>
    </tr>`+GFDriverBreaks.table(r,idx+1,8);
  }).join('') + gfReturnRow(r, [['#',''],['Cliente',GF_RETURN_TITLE],['Arrivo previsto',`<strong>${gfReturnPlanned(r)}</strong>`],
    ['Scarico',''],['Finestra',''],['Carico',''],['Requisiti',''],['Tracking e note','']]);
  return `<div class="gf-stack" data-gap="lg" data-scheduled-detail>
    ${cancelled
      ? gfRouteDetailHeader(`Giro annullato · ${day}`, r.nome || 'Giro consegne', '<span class="gf-badge" data-status="danger" data-dot>Annullato</span>')
      : gfRouteDetailHeader(`Giro programmato · ${day}`, r.nome || 'Giro consegne', gfLateStartBadge(r) || '<span class="gf-badge" data-status="warning" data-dot>Programmato</span>')}
    ${cancelled ? '' : gfLateStartAlert(r)}
    <div class="gf-stat-strip" data-icons="side" data-fit aria-label="Numeri del giro">
      ${gfStatCell('home','neutral','Partenza', r.orario_partenza || '-', 'dal deposito')}
      ${gfStatCell('clock','1','Rientro previsto', r.rientro_stimato_aggiornato || r.orario_rientro_stimato || '-', 'dopo '+dashScheduledMinutes(r.totale_minuti))}
      ${gfStatCell('route','2','Percorso', r.totale_km == null ? '-' : gfDecimal(r.totale_km), 'km')}
      ${gfStatCell('pin','4','Fermate', String(rows.length), '', '', 'sm')}
      ${gfStatCell('euro','5','Costo operativo', dashScheduledMoney(total), Number(r.toll_estimated_eur) > 0 ? 'pedaggi inclusi' : (energy.electric ? 'energia' : 'carburante'))}
    </div>
    <section class="gf-route-panel" aria-label="Percorso e fermate del giro">
      <div class="gf-route-panel__map">
        <div class="gf-route-panel__heading"><div><h3 class="gf-title">Percorso del giro</h3><p class="gf-muted">${esc(r.eta_label || 'ETA storico salvato')}${r.traffic_status==='unavailable' ? ' · traffico non disponibile, usati i tempi stradali salvati' : ''}</p></div></div>
        <div class="gf-route-panel__canvas" data-route-map></div>
        <div class="gf-legend"><span><i></i>Da fare</span><span><span class="gf-badge" data-kind="ztl">ZTL</span>Accesso limitato</span><span><span class="gf-badge" data-kind="tail-lift">Sponda</span>Richiesta</span></div>
      </div>
      <div class="gf-route-panel__detail">
        <div class="gf-crew"><div><small>Autista</small><strong>${esc(r.driver_name || 'Non assegnato')}</strong></div><div><small>Mezzo</small><strong>${esc(r.vehicle_name || '-')}</strong></div></div>
        ${r.driver_schedule_error ? `<div class="gf-alert" data-status="danger" role="alert"><div class="gf-alert__body"><p class="gf-alert__text">${esc(r.driver_schedule_error)}</p></div></div>` : ''}
        ${gfRouteCostsHtml(r)}
        ${gfRouteNoticesHtml(rows)}
        ${cancelled ? `<div class="gf-alert" data-status="danger" role="status"><div class="gf-alert__body"><p class="gf-alert__text">Giro annullato${r.cancelled_at ? ' il '+esc(new Date(r.cancelled_at).toLocaleString('it-IT',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})) : ''}. Gli ordini collegati sono tornati da pianificare.</p></div></div>` : `<div class="gf-route-panel__footer gf-cluster">
          <button type="button" class="gf-button" data-variant="secondary" onclick="refreshRouteTraffic(${Number(r.id)}, 'dashboardScheduledPage', 'scheduled')">Aggiorna ETA con traffico</button>
          <button type="button" class="gf-button" data-variant="primary" onclick="openProgrammedRouteForEdit(${Number(r.id)}, true)">Modifica dalla pianificazione</button>
        </div>`}
      </div>
    </section>
    <section class="gf-panel" aria-labelledby="scheduledStopsTitle">
      <header class="gf-panel__header"><div><h3 class="gf-panel__title" id="scheduledStopsTitle">Dettaglio completo delle fermate</h3><p class="gf-muted">Finestre di scarico, carico, requisiti, tracking e note</p></div></header>
      <div id="scheduledStopsTable">${rows.length ? `<div class="gf-table-wrap"><table class="gf-table" data-gf-responsive="cards">
        <thead><tr><th scope="col">#</th><th scope="col">Cliente</th><th scope="col">Arrivo previsto</th><th scope="col">Scarico</th><th scope="col">Finestra</th><th scope="col">Carico</th><th scope="col">Requisiti</th><th scope="col">Tracking e note</th></tr></thead>
        <tbody>${gfDepartureRow(r, [['#',''],['Cliente',GF_DEPARTURE_TITLE],['Arrivo previsto',`<strong>${gfDeparturePlanned(r)}</strong>`],
          ['Scarico',''],['Finestra',''],['Carico',''],['Requisiti',''],['Tracking e note','']])}${GFDriverBreaks.table(r,0,8)}${tableRows}</tbody></table></div>` : '<div class="gf-empty"><p>Nessuna fermata collegata a questo giro.</p></div>'}</div>
    </section>
  </div>`;
}

function renderDashboardScheduledSubpage(routes, selectedRoute){
  const page = document.getElementById('dashboardScheduledPage');
  if(!page) return;
  dashboardScheduledRoutes = routes || [];
  if(!dashboardScheduledRoutes.length){
    page.innerHTML = `<div class="gf-empty"><h2>Nessun giro programmato</h2><p>I giri salvati e assegnati compariranno qui finché l’autista non li avvia.</p><button type="button" class="gf-button" data-variant="primary" onclick="openPlanningSelection()">Pianifica un giro</button></div>`;
    return;
  }
  if(selectedRoute && selectedRoute.data_giro) dashboardScheduledDay = selectedRoute.data_giro;
  if(!dashboardScheduledDay){
    // Si parte da oggi; se oggi non ha giri, dal primo giorno successivo che ne ha.
    const today = todayIso();
    const next = dashboardScheduledRoutes.map(r=>r.data_giro).filter(d=>d && d >= today).sort()[0];
    dashboardScheduledDay = dashboardScheduledRoutes.some(r=>r.data_giro===today) || !next ? today : next;
  }
  const cancelRoute = document.getElementById('scheduledCancelRouteBtn');
  if(cancelRoute) cancelRoute.hidden = !selectedRoute || selectedRoute.status === 'annullato';
  // «+ Pianifica giro» solo nella settimana dei giri programmati, non nel dettaglio di un giro.
  document.querySelector('[data-scheduled-plan]')?.classList.toggle('gf-hidden', !!selectedRoute);
  if(selectedRoute){
    // Il giro scelto si apre a pagina intera; il pulsante indietro torna alla settimana.
    dashboardScheduledSelectedId = selectedRoute.id;
    page.innerHTML = dashboardScheduledDetailHtml(selectedRoute);
    gfRouteDetailBack('Torna ai giri programmati', closeDashboardScheduledRoute);
    window.scrollTo?.(0, 0);
    gfDrawRouteMap(selectedRoute, page);
    return;
  }
  page.innerHTML = dashboardScheduledWeekHtml() + dashboardScheduledDayHtml() + dashboardStaleRoutesHtml();
}

// Giri dei giorni passati mai avviati: restano «programmati» e tengono legati i loro ordini.
// Una riga discreta in fondo alla pagina li conta e permette di annullarli tutti (gli ordini tornano da pianificare).
function dashboardStaleRoutes(){
  const today = todayIso();
  return dashboardScheduledRoutes.filter(r => r.data_giro && r.data_giro < today && r.status === 'programmato' && !r.started_at);
}
function dashboardStaleRoutesHtml(){
  const stale = dashboardStaleRoutes();
  if(!stale.length) return '';
  const oldest = stale.map(r => r.data_giro).sort()[0];
  const canManage = !window.GFCompanyAccess?.isCollaborator() || window.GFCompanyAccess.can('routes.manage');
  const action = canManage
    ? ` oppure <button type="button" class="gf-button" data-variant="link" onclick="cancelStaleScheduledRoutes(this)">${stale.length === 1 ? 'annullalo' : `annulla i ${stale.length} giri`}</button> (gli ordini tornano da pianificare)`
    : '';
  return `<p class="gf-muted" role="note" data-stale-routes>${gfCount(stale.length, 'giro dei giorni scorsi mai avviato', 'giri dei giorni scorsi mai avviati')} (dal ${esc(gfDateIt(oldest))}): i loro ordini restano assegnati. ${stale.length === 1 ? 'Lo trovi' : 'Li trovi'} nello <button type="button" class="gf-button" data-variant="link" onclick="showTab('storico')">Storico</button> come «Mai avviati»${action}.</p>`;
}
async function cancelStaleScheduledRoutes(button){
  const stale = dashboardStaleRoutes();
  if(!stale.length || !confirm(`Annullare ${gfCount(stale.length, 'giro mai avviato', 'giri mai avviati')} dei giorni scorsi?

Gli ordini collegati tornano da pianificare. I giri restano nello Storico come annullati.`)) return;
  if(button) button.disabled = true;
  let done = 0; const failed = [];
  for(const r of stale){
    try{ await api(`/api/routes/${Number(r.id)}/cancel`, {method:"POST", body:"{}"}); done++; }
    catch(e){ failed.push(r.nome || `Giro ${r.id}`); }
  }
  toast(failed.length ? `${gfCount(done, 'giro annullato', 'giri annullati')}; non riuscito: ${failed.slice(0, 3).join(', ')}` : `${gfCount(done, 'giro annullato', 'giri annullati')}: gli ordini sono di nuovo da pianificare.`);
  await loadDashboardScheduledPage();
  Promise.allSettled([loadDashboardHome()]);
}

// "Giri completati" confluisce nello Storico: si apre lo Storico con il pannello del giro scelto.
async function openDashboardCompletedPage(routeId=null){
  dashboardCompletedSelectedId = routeId || dashboardCompletedSelectedId;
  showTab('storico');
  try{ await window.GFHistory.load(routeId); }catch(e){ toast(e.message); }
}

async function loadDashboardCompletedPage(routeId=null){
  await openDashboardCompletedPage(routeId);
}


// -----------------------------------------------------------------------------
// Informativa cookie tecnici Dashboard
// -----------------------------------------------------------------------------
function showCookieNoticeIfNeeded(){
  const notice = document.getElementById("cookieNotice");
  if(!notice) return;
  if(localStorage.getItem("gf_cookie_notice_ok") === "1") return;
  // Mostra il banner solo nell'area gestionale, non mentre l'utente è ancora nella schermata login.
  const app = document.getElementById("app");
  if(app && app.classList.contains("hidden")) return;
  notice.classList.remove("hidden");
}

function acceptCookieNotice(){
  localStorage.setItem("gf_cookie_notice_ok", "1");
  const notice = document.getElementById("cookieNotice");
  if(notice) notice.classList.add("hidden");
}

window.addEventListener("DOMContentLoaded", () => {
  bindLoginRecoveryActions();
  bindCompanyProfileDirtyTracking();
  setTimeout(showCookieNoticeIfNeeded, 900);
});


/* ------------------------------------------------------------------
   v29 - Profilo azienda + onboarding iniziale
------------------------------------------------------------------ */
let onboardingStateV29 = null;
let companyProfileBaselineV29 = "";
let companyProfileDirtyV29 = false;

function getCompanyProfilePayload(){
  return {
    company_name: val("companyNameInput"),
    company_email: val("companyEmailInput"),
    company_phone: val("companyPhoneInput"),
    company_vat: val("companyVatInput"),
    company_address: val("companyAddressInput"),
    company_city: val("companyCityInput"),
    company_zip: val("companyZipInput"),
    company_country: val("companyCountryInput") || "Italia",
    company_fiscal_code: val("companyFiscalCodeInput"),
    company_pec: val("companyPecInput"),
    company_sdi: val("companySdiInput"),
    company_legal_address: val("companyLegalAddressInput"),
    company_billing_address: val("companyBillingAddressInput"),
    company_activity_type: val("companyActivityTypeInput"),
    company_size: val("companySizeInput"),
    daily_deliveries: val("companyDailyDeliveriesInput"),
    company_logo_url: val("companyLogoUrl"),
    company_brand_color: val("companyBrandColor")
  };
}

function companyProfileSignatureV29(){
  return JSON.stringify(getCompanyProfilePayload());
}

function renderCompanyProfileDirtyStateV29(){
  const bar = document.getElementById("companySaveBar");
  if(bar) bar.classList.toggle("hidden", !companyProfileDirtyV29);
  if(document.body) document.body.classList.toggle("gf-company-dirty", companyProfileDirtyV29);
}

function setCompanyProfileBaselineV29(){
  companyProfileBaselineV29 = companyProfileSignatureV29();
  companyProfileDirtyV29 = false;
  renderCompanyProfileDirtyStateV29();
}

function updateCompanyProfileDirtyStateV29(){
  if(!companyProfileBaselineV29) return;
  companyProfileDirtyV29 = companyProfileSignatureV29() !== companyProfileBaselineV29;
  renderCompanyProfileDirtyStateV29();
}

function companyProfileHasUnsavedChanges(){
  return !!companyProfileDirtyV29;
}

function emphasizeCompanySaveBar(){
  const bar = document.getElementById("companySaveBar");
  if(!bar) return;
  bar.classList.remove("attention");
  void bar.offsetWidth;
  bar.classList.add("attention");
  setTimeout(()=>bar.classList.remove("attention"), 700);
  const saveBtn = document.getElementById("companySaveChangesBtn");
  if(saveBtn) saveBtn.focus({preventScroll:true});
}

function blockCompanyNavigationForUnsavedChanges(){
  if(!companyProfileDirtyV29) return false;
  emphasizeCompanySaveBar();
  toast("Hai modifiche non salvate. Salva o annulla prima di cambiare sezione.");
  return true;
}

async function cancelCompanyProfileChanges(){
  if(!companyProfileDirtyV29) return;
  const data = await loadCompanyProfile(false);
  if(data){
    toast("Modifiche annullate");
  }else{
    alert("Impossibile ripristinare i dati salvati. Riprova.");
  }
}

function bindCompanyProfileDirtyTracking(){
  const tab = document.getElementById("tab-company");
  if(!tab || tab.dataset.dirtyTrackingReady === "true") return;
  tab.dataset.dirtyTrackingReady = "true";
  const onEdit = (event) => {
    if(!event.target?.matches?.("input, select, textarea")) return;
    updateCompanyProfileDirtyStateV29();
  };
  tab.addEventListener("input", onEdit);
  tab.addEventListener("change", onEdit);
  window.addEventListener("beforeunload", (event) => {
    if(!companyProfileDirtyV29) return;
    event.preventDefault();
    event.returnValue = "";
  });
}

function setCompanyLogoPreview(){
  const hidden = document.getElementById("companyLogoUrl");
  const preview = document.getElementById("companyLogoPreview");
  if(!preview) return;
  const logo = hidden?.value || "";
  const name = val("companyNameInput") || localStorage.getItem("girofacile_company_name") || "GF";
  const initials = (name || "GF").trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase() || "GF";
  preview.innerHTML = logo ? `<img src="${logo}" alt="Logo azienda">` : initials;
}

async function loadCompanyProfile(showToast=false){
  try{
    const data = await api("/api/company-profile");
    set("companyNameInput", data.company_name || "");
    set("companyEmailInput", data.company_email || "");
    set("companyPhoneInput", data.company_phone || "");
    set("companyVatInput", data.company_vat || "");
    set("companyAddressInput", data.company_address || "");
    set("companyCityInput", data.company_city || "");
    set("companyZipInput", data.company_zip || "");
    set("companyCountryInput", data.company_country || "Italia");
    set("companyFiscalCodeInput", data.company_fiscal_code || "");
    set("companyPecInput", data.company_pec || "");
    set("companySdiInput", data.company_sdi || "");
    set("companyLegalAddressInput", data.company_legal_address || "");
    set("companyBillingAddressInput", data.company_billing_address || "");
    window.GFCompanyReference?.syncAddresses?.();
    set("companyActivityTypeInput", data.company_activity_type || "");
    set("companySizeInput", data.company_size || "");
    set("companyDailyDeliveriesInput", data.daily_deliveries || "");
    setSectorConfigV47(data);
    fillSectorSelectV47("companySectorInput", data.company_sector || "");
    set("companyLogoUrl", data.company_logo_url || "");
    setCompanyLogoPreview();
    set("companyBrandColor", data.company_brand_color || "");
    window.GFCompanyReference?.setColor?.(data.company_brand_color);
    setCompanyProfileBaselineV29();
    localStorage.setItem("girofacile_company_name", data.company_name || currentSessionUser?.company_name || "");
    currentSessionUser = {...(currentSessionUser || {}), company_name: data.company_name || currentSessionUser?.company_name || "", company_logo_url: data.company_logo_url || ""};
    // Nome/logo aziendale e identità dell'account sono due domini distinti:
    // il profilo operatore non deve essere sovrascritto dai dati aziendali.
    loadProfilePanel();
    if(showToast) toast("Profilo azienda aggiornato");
    return data;
  }catch(e){
    console.warn("loadCompanyProfile", e);
    return null;
  }
}

async function saveCompanyProfile(){
  if(!companyProfileDirtyV29) return;
  const btn = document.getElementById("companySaveChangesBtn");
  const original = btn?.textContent || "Salva modifiche";
  if(btn){
    if(btn.dataset.saving === "1") return;
    btn.dataset.saving = "1";
    btn.disabled = true;
    btn.textContent = "Salvataggio...";
  }
  try{
    const payload = getCompanyProfilePayload();
    await api("/api/company-profile", {method:"PUT", body:JSON.stringify(payload)});
    await loadCompanyProfile(false);
    if(!window.GFCompanyAccess?.isCollaborator()) await loadOnboardingStatus(false);
    toast("Modifiche azienda salvate");
  }catch(e){
    alert(e.message || "Errore salvataggio profilo azienda");
  }finally{
    if(btn){
      btn.disabled = false;
      btn.textContent = original;
      btn.dataset.saving = "0";
    }
  }
}

function onboardingStepHtml(step){
  const icon = step.done ? "✓" : "•";
  return `<button type="button" class="gf-list-item" onclick="showTab('${esc(step.tab)}'); closeOnboardingPanel();">
    <span class="gf-badge" data-status="${step.done ? 'success' : 'neutral'}">${icon}</span>
    <span class="gf-list-item__main"><strong>${esc(step.label)}</strong><small>${step.done ? 'Completato' : 'Da completare'}</small></span>
  </button>`;
}

function renderOnboardingStatus(data){
  onboardingStateV29 = data;
  if(!data) return;
  const label = `${data.progress || 0}/${data.total || 0}`;
  const pct = data.percent || 0;
  const setText=(id,v)=>{ const el=document.getElementById(id); if(el) el.textContent=v; };
  setText("onboardingProgressLabel", label);
  setText("onboardingModalProgressLabel", label);
  ["onboardingProgressFill","onboardingModalProgressFill"].forEach(id=>{ const el=document.getElementById(id); if(el) el.dataset.gfWidth = String(Math.max(0, Math.min(100, Math.round(pct / 5) * 5))); });
  const html = (data.steps || []).map(onboardingStepHtml).join("");
  const list = document.getElementById("onboardingStepsList"); if(list) list.innerHTML = html;
  const modalList = document.getElementById("onboardingModalSteps"); if(modalList) modalList.innerHTML = html;
  const layout = document.getElementById("companyLayoutV29");
  const badge = document.getElementById("companyConfiguredBadge");
  const guideBtn = document.getElementById("showOnboardingBtn");
  const done = !!data.completed;
  layout?.querySelector("[data-onboarding-card]")?.classList.toggle("hidden", done);
  if(badge) badge.classList.toggle("hidden", !done);
  if(guideBtn) guideBtn.classList.toggle("hidden", done);
}

async function loadOnboardingStatus(showIfNeeded=false){
  try{
    const data = await api("/api/onboarding/status");
    renderOnboardingStatus(data);
    if(showIfNeeded && !data.completed && !data.dismissed && !data.tutor_pending){
      setTimeout(()=>openOnboardingPanel(), 600);
    }
    return data;
  }catch(e){
    console.warn("loadOnboardingStatus", e);
    return null;
  }
}

function openOnboardingPanel(){
  loadOnboardingStatus(false);
  const el=document.getElementById("onboardingOverlay");
  if(el) el.classList.remove("hidden");
}
function closeOnboardingPanel(ev){
  if(ev && ev.target && ev.target.id !== "onboardingOverlay") return;
  const el=document.getElementById("onboardingOverlay");
  if(el) el.classList.add("hidden");
}
async function dismissOnboarding(){
  try{ await api("/api/onboarding/dismiss", {method:"POST", body:"{}"}); }catch(e){ console.warn('GiroFacile: operazione non completata', e); }
  closeOnboardingPanel();
}
async function completeOnboarding(){
  try{
    await api("/api/onboarding/complete", {method:"POST", body:"{}"});
    await loadOnboardingStatus(false);
    closeOnboardingPanel();
    toast("Configurazione iniziale completata");
  }catch(e){ alert(e.message || "Errore aggiornamento onboarding"); }
}

// -----------------------------------------------------------------------------
// V30 - Notifiche interne Dashboard
// -----------------------------------------------------------------------------
let notificationsCacheV30 = [];
let notificationsPollV30 = null;
// Ogni quanto la Dashboard chiede al server notifiche e nuovi ordini.
const NOTIFICATIONS_POLL_MS = 30000;
// Tornando sulla scheda si aggiorna subito, ma non più di una volta ogni 10 secondi.
const NOTIFICATIONS_REFRESH_MIN_MS = 10000;
let notificationsLoadedAtV30 = 0;

// Avvia (o riavvia) il controllo periodico. Con la scheda del browser nascosta
// non interroga il server; al ritorno sulla scheda aggiorna subito.
function startNotificationsPollV30(){
  if(notificationsPollV30) clearInterval(notificationsPollV30);
  notificationsPollV30 = setInterval(()=>{ if(!document.hidden) loadNotificationsV30(false); }, NOTIFICATIONS_POLL_MS);
}
document.addEventListener("visibilitychange", ()=>{
  if(!document.hidden && notificationsPollV30 && Date.now() - notificationsLoadedAtV30 > NOTIFICATIONS_REFRESH_MIN_MS) loadNotificationsV30(false);
});

function notificationTimeLabelV30(value){
  if(!value) return "";
  const d = new Date(value);
  if(Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff/60000);
  if(min < 1) return "Adesso";
  if(min < 60) return `${min} min fa`;
  const h = Math.floor(min/60);
  if(h < 24) return `${h} h fa`;
  return d.toLocaleDateString("it-IT", {day:"2-digit", month:"2-digit"});
}

// Icona colorata della notifica (stesse icone e toni degli avvisi del giro).
const GF_NOTIFICATION_ICONS = {
  chat: ['M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z', '4'],
  agent_customer: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 8 0 0 1 16 0', '1'],
  route_started: ['M8 5v14l11-7z', '1'],
  route_completed: ['M5 12l4 4 10-10', '3'],
  delivery_missed: ['M12 9v4 M12 17h.01 M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', '5'],
  order_new: ['M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10', '2'],
  address: ['M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', '5']
};
function notificationIconV30(type){
  const [path, tone] = GF_NOTIFICATION_ICONS[type] || ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0', 'neutral'];
  return `<span class="gf-stat-strip__icon" data-tone="${tone}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></span>`;
}
// Gruppo della notifica: Oggi, Ieri o la data.
function notificationDayLabelV30(value){
  const d = new Date(value);
  if(!value || Number.isNaN(d.getTime())) return 'Precedenti';
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86400000);
  if(diff === 0) return 'Oggi';
  if(diff === 1) return 'Ieri';
  return d.toLocaleDateString('it-IT', {weekday:'long', day:'numeric', month:'long'});
}
function notificationClockV30(value){
  const d = new Date(value);
  return !value || Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('it-IT', {hour:'2-digit', minute:'2-digit'});
}

async function loadNotificationsV30(openDropdown=false){
  const bell = document.getElementById("notificationBellBtn");
  if(!bell) return;
  bell.classList.remove("hidden");
  notificationsLoadedAtV30 = Date.now();
  try{
    const data = await api("/api/notifications?limit=25");
    notificationsCacheV30 = data.items || [];
    renderNotificationBadgeV30(data.unread || 0);
    renderNotificationsDropdownV30(data.unread || 0);
    if(openDropdown) showNotificationsDropdownV30(true);
    await renderOrdersBadgeV30(data.orders_unread || 0);
  }catch(e){
    // Non bloccare mai la dashboard per le notifiche.
    console.warn("Errore notifiche", e);
  }
}

function renderNotificationBadgeV30(unread){
  const bell = document.getElementById("notificationBellBtn");
  if(bell) bell.setAttribute("aria-label", unread > 0 ? `Notifiche: ${unread} da leggere` : "Notifiche: nessuna da leggere");
  const badge = document.getElementById("notificationBadge");
  if(!badge) return;
  if(unread > 0){
    badge.textContent = unread > 99 ? "99+" : String(unread);
    badge.classList.remove("hidden");
  }else{
    badge.classList.add("hidden");
  }
}

function ordersTabOpenV30(){
  const tab = document.getElementById("tab-ordini");
  return !!tab && !tab.classList.contains("hidden") && !document.hidden;
}

// Contatore "nuovi ordini" accanto alla voce Ordini del menu. Se l'utente sta
// già guardando gli ordini, la lista si aggiorna da sola e gli ordini sono visti.
async function renderOrdersBadgeV30(count){
  const badge = document.getElementById("sidebarOrdersBadge");
  if(count > 0 && ordersTabOpenV30()){
    await GFOrders.load();
    await markOrdersSeenV30(true);
    return;
  }
  if(!badge) return;
  if(count > 0){
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.setAttribute("aria-label", count === 1 ? "1 nuovo ordine" : `${count} nuovi ordini`);
    badge.classList.remove("hidden");
  }else{
    badge.classList.add("hidden");
  }
}

// Aprendo la sezione Ordini i nuovi ordini contano come visti.
async function markOrdersSeenV30(force=false){
  const badge = document.getElementById("sidebarOrdersBadge");
  if(!force && (!badge || badge.classList.contains("hidden"))) return;
  if(badge) badge.classList.add("hidden");
  try{
    await api("/api/notifications/read-all?type=order_new", {method:"POST", body:"{}"});
    await loadNotificationsV30(false);
  }catch(e){ console.warn("GiroFacile: operazione non completata", e); }
}

function renderNotificationsDropdownV30(unread){
  const list = document.getElementById("notificationList");
  const sub = document.getElementById("notificationSubtitle");
  if(sub) sub.textContent = unread ? `${unread} da leggere` : "Tutto letto";
  const readAll = document.getElementById("notificationReadAll");
  if(readAll) readAll.disabled = !unread;
  if(!list) return;
  if(!notificationsCacheV30.length){
    list.innerHTML = `<div class="gf-empty"><p>Nessuna notifica operativa.</p></div>`;
    return;
  }
  // Variante A (19 novembre 2026): righe con icona colorata, titolo e ora sulla stessa linea, raggruppate per giorno.
  const row = n => {
    const action = n.action_tab ? `<button type="button" class="gf-button" data-variant="link" data-size="sm" onclick="openNotificationActionV30(${n.id}, '${esc(n.action_tab)}')">${esc(n.action_label || 'Apri')}</button>` : "";
    return `<div class="gf-list-item"${n.is_read ? "" : ' aria-current="true"'}>${notificationIconV30(n.type)}
      <span class="gf-list-item__main">
        <span class="gf-cluster" data-justify="between"><strong>${esc(n.title || 'Notifica')}</strong><small title="${esc(notificationTimeLabelV30(n.created_at))}">${esc(notificationClockV30(n.created_at))}</small></span>
        <small>${esc(n.message || '')}</small>
        <span class="gf-cluster">${action}${!n.is_read ? `<button type="button" class="gf-button" data-variant="ghost" data-size="sm" onclick="markNotificationReadV30(${n.id})">Segna letta</button>` : ""}</span>
      </span></div>`;
  };
  const groups = [];
  notificationsCacheV30.forEach(n => {
    const day = notificationDayLabelV30(n.created_at);
    const last = groups[groups.length - 1];
    if(last && last.day === day) last.items.push(n); else groups.push({day, items:[n]});
  });
  list.innerHTML = groups.map(g => `<div class="gf-notification"><p class="gf-kicker">${esc(g.day)}</p></div><div class="gf-list">${g.items.map(row).join("")}</div>`).join("");
}

function showNotificationsDropdownV30(show){
  const dd = document.getElementById("notificationDropdown");
  if(dd) dd.classList.toggle("hidden", !show);
  document.querySelectorAll('[data-gf-notification-trigger]').forEach(button=>button.setAttribute('aria-expanded', String(!!show)));
}

function toggleNotificationsDropdown(){
  const dd = document.getElementById("notificationDropdown");
  const willOpen = dd && dd.classList.contains("hidden");
  showNotificationsDropdownV30(!!willOpen);
  if(willOpen) loadNotificationsV30(false);
}

async function markNotificationReadV30(id){
  try{
    await api(`/api/notifications/${id}/read`, {method:"POST", body:"{}"});
    await loadNotificationsV30(true);
  }catch(e){ toast("Errore notifica: " + (e.message || "Errore")); }
}

async function markAllNotificationsRead(){
  try{
    await api("/api/notifications/read-all", {method:"POST", body:"{}"});
    await loadNotificationsV30(true);
  }catch(e){ toast("Errore notifiche: " + (e.message || "Errore")); }
}

async function openNotificationActionV30(id, tab){
  try{ await api(`/api/notifications/${id}/read`, {method:"POST", body:"{}"}); }catch(e){ console.warn('GiroFacile: operazione non completata', e); }
  showNotificationsDropdownV30(false);
  showTab(tab);
  setTimeout(()=>loadNotificationsV30(false), 250);
}

document.addEventListener("click", function(e){
  const center = e.target.closest && e.target.closest(".notification-center-v30, [data-gf-notification-trigger]");
  if(!center) showNotificationsDropdownV30(false);
});
document.addEventListener("keydown", function(e){
  if(e.key === "Escape") showNotificationsDropdownV30(false);
});

window.toggleNotificationsDropdown = toggleNotificationsDropdown;
window.markAllNotificationsRead = markAllNotificationsRead;
window.markNotificationReadV30 = markNotificationReadV30;
window.openNotificationActionV30 = openNotificationActionV30;


// -----------------------------------------------------------------------------
// v49 - Account legato al settore + Dashboard iniziale pulita
// -----------------------------------------------------------------------------
let gfWorkspaceOperationalV49 = true;
const GF_COMMON_TABS_V49 = new Set(["dashboard", "company", "settings"]);
const GF_OPERATIONAL_TABS_V49 = new Set([
  "giro", "clienti", "agenti", "report", "depositi", "mezzi", "autisti", "storico",
  "chat-autisti", "integrations", "dashboard-scheduled", "dashboard-in-progress", "dashboard-completed"
]);

function isWorkspaceOperationalV49(){
  return !!gfWorkspaceOperationalV49;
}

function applyWorkspaceStateV49(operational){
  gfWorkspaceOperationalV49 = !!operational;
  document.body.classList.toggle("workspace-empty-v49-active", !gfWorkspaceOperationalV49);
  document.querySelectorAll("[data-workspace-operational='1']").forEach(el => {
    el.classList.toggle("hidden", !gfWorkspaceOperationalV49);
  });
  document.querySelectorAll("[data-workspace-common='1']").forEach(el => {
    el.classList.remove("hidden");
  });
  const empty = document.getElementById("workspaceEmptyDashboardV49");
  if(empty) empty.classList.toggle("hidden", gfWorkspaceOperationalV49);
  renderWorkspaceIntroV49();
}

function renderWorkspaceIntroV49(){
  const nameEl = document.getElementById("workspaceSectorNameV49");
  const subEl = document.getElementById("workspaceSectorSubtitleV49");
  if(nameEl) nameEl.textContent = gfSectorConfigV47?.name || "Settore non configurato";
  if(subEl) subEl.textContent = gfSectorConfigV47?.subtitle || "GiroFacile preparerà interfaccia, testi e funzioni in base al settore aziendale.";
}

function ensureSupportModalV60(){
  if(document.getElementById("supportTicketModalV60")) return;
  const wrap = document.createElement("div");
  wrap.id = "supportTicketModalV60";
  wrap.className = "gf-overlay hidden";
  wrap.innerHTML = `
    <div class="gf-modal" role="dialog" aria-modal="true" aria-labelledby="supportTicketTitleV60">
      <header class="gf-modal__header">
        <div>
          <h2 class="gf-modal__title" id="supportTicketTitleV60">Invia ticket assistenza</h2>
          <p class="gf-muted" id="supportTicketSubtitleV60">Descrivi il problema al supporto GiroFacile.</p>
        </div>
        <button type="button" class="gf-icon-button" aria-label="Chiudi" onclick="closeSupportTicketModalV60()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18"/></svg></button>
      </header>
      <div class="gf-modal__body gf-stack">
        <input type="hidden" id="supportTicketErrorIdV60">
        <label class="gf-field" for="supportTicketSubjectV60"><span class="gf-field__label">Oggetto</span><input class="gf-input" id="supportTicketSubjectV60" type="text" placeholder="Es. Errore calcolo percorso"></label>
        <label class="gf-field" for="supportTicketMessageV60"><span class="gf-field__label">Descrizione problema</span><textarea class="gf-textarea" id="supportTicketMessageV60" rows="6" placeholder="Spiega cosa stavi facendo, quale pulsante hai cliccato e cosa è successo..."></textarea></label>
        <label class="gf-check"><input id="supportTicketNotifyV60" type="checkbox" checked> Avvisami via email quando il problema è risolto</label>
        <p id="supportTicketLinkedErrorV60" class="gf-alert hidden" data-status="warning"></p>
        <div><button type="button" id="supportTicketAiBtnV67" class="gf-button hidden" data-variant="secondary" onclick="generateSupportTicketTextAIv67()">Genera testo assistito AI</button></div>
        <p id="supportTicketAiHintV67" class="gf-muted hidden">Disponibile solo per ticket collegati a un errore sistema e piano Pro.</p>
        <section class="gf-stack" data-gap="sm" id="supportTicketHistoryV1" hidden aria-label="Le tue richieste"></section>
        <div class="gf-cluster" data-legal="support"><span class="gf-muted">Informazioni legali</span>
          <a href="/sicurezza" target="_blank" rel="noopener">Sicurezza</a>
          <a href="/dpa-responsabile-trattamento" target="_blank" rel="noopener">DPA</a>
          <a href="/subprocessors" target="_blank" rel="noopener">Fornitori</a>
        </div>
      </div>
      <footer class="gf-modal__footer">
        <button type="button" class="gf-button" data-variant="secondary" onclick="closeSupportTicketModalV60()">Annulla</button>
        <button type="button" class="gf-button" data-variant="primary" onclick="submitSupportTicketV60()">Invia ticket</button>
      </footer>
    </div>`;
  document.body.appendChild(wrap);
}

function openSupportPanelV49(errorId=null, suggestedMessage=""){
  if(window.GFCompanyAccess?.isCollaborator() && !GFCompanyAccess.can('support.write')) return;
  ensureSupportModalV60();
  const modal = document.getElementById("supportTicketModalV60");
  const subject = document.getElementById("supportTicketSubjectV60");
  const msg = document.getElementById("supportTicketMessageV60");
  const hidden = document.getElementById("supportTicketErrorIdV60");
  const linked = document.getElementById("supportTicketLinkedErrorV60");
  hidden.value = errorId || "";
  subject.value = errorId ? `Problema tecnico collegato all'errore #${errorId}` : "Richiesta assistenza";
  msg.value = suggestedMessage || "";
  const aiBtn = document.getElementById("supportTicketAiBtnV67");
  const aiHint = document.getElementById("supportTicketAiHintV67");
  if(errorId){
    linked.classList.remove("hidden");
    linked.textContent = `Questo ticket verrà collegato all'errore di sistema #${errorId}. Quando il ticket sarà chiuso, anche l'errore verrà segnato come risolto.`;
    aiBtn?.classList.toggle("hidden", !currentSessionUser?.limits?.has_ai);
    aiHint?.classList.remove("hidden");
  }else{
    linked.classList.add("hidden");
    linked.textContent = "";
    aiBtn?.classList.add("hidden");
    aiHint?.classList.add("hidden");
  }
  modal.classList.remove("hidden");
  loadSupportTicketHistoryV1();
}
// Le richieste già inviate con il loro stato: la risposta arriva per email alla chiusura.
async function loadSupportTicketHistoryV1(){
  const host = document.getElementById("supportTicketHistoryV1");
  if(!host) return;
  if(window.GFCompanyAccess?.isCollaborator() && !GFCompanyAccess.can('support.read')){ host.hidden = true; return; }
  try{
    const res = await api("/api/support/tickets");
    const items = (Array.isArray(res) ? res : (res.items || [])).slice(0, 5);
    if(!items.length){ host.hidden = true; host.innerHTML = ""; return; }
    const label = {aperto:["Aperta","warning"], in_lavorazione:["In lavorazione","info"], chiuso:["Risolta","success"]};
    host.innerHTML = `<strong class="gf-field__label">Le tue richieste</strong><ul class="gf-list">${items.map(t => {
      const [text, tone] = label[t.status] || [t.status || "—", "info"];
      const when = t.created_at ? new Date(t.created_at.endsWith("Z") ? t.created_at : t.created_at + "Z").toLocaleDateString("it-IT", {day:"2-digit", month:"2-digit"}) : "";
      return `<li class="gf-list-item"><div class="gf-list-item__main"><strong>${esc(t.oggetto || "Richiesta assistenza")}</strong><small class="gf-muted">${esc(when)}${t.status === "chiuso" ? " · risposta inviata via email" : ""}</small></div><span class="gf-badge" data-status="${tone}">${esc(text)}</span></li>`;
    }).join("")}</ul>`;
    host.hidden = false;
  }catch(e){ host.hidden = true; }
}

function closeSupportTicketModalV60(){
  document.getElementById("supportTicketModalV60")?.classList.add("hidden");
}

async function generateSupportTicketTextAIv67(){
  if(window.GFCompanyAccess?.isCollaborator() && !GFCompanyAccess.can('support.write')) return;
  const errorIdRaw = document.getElementById("supportTicketErrorIdV60")?.value || "";
  if(!errorIdRaw){ alert("Testo assistito disponibile solo per ticket collegati a un errore sistema."); return; }
  const btn = document.getElementById("supportTicketAiBtnV67");
  const msg = document.getElementById("supportTicketMessageV60");
  const subject = document.getElementById("supportTicketSubjectV60");
  const old = btn?.textContent || "Genera testo assistito AI";
  if(btn) btn.textContent = "Genero testo...";
  try{
    const r = await api("/api/support/tickets/assist-text", {method:"POST", body:JSON.stringify({system_error_id: parseInt(errorIdRaw)})});
    if(subject && r.subject) subject.value = r.subject;
    if(msg){ msg.value = r.message || r.text || ""; msg.focus(); }
    toast("Testo assistito inserito. Puoi modificarlo prima di inviare il ticket.");
  }catch(e){ alert(e.message || "Impossibile generare il testo assistito."); }
  finally{ if(btn) btn.textContent = old; }
}

async function submitSupportTicketV60(){
  if(window.GFCompanyAccess?.isCollaborator() && !GFCompanyAccess.can('support.write')) return;
  const subject = document.getElementById("supportTicketSubjectV60")?.value?.trim() || "Richiesta assistenza";
  const message = document.getElementById("supportTicketMessageV60")?.value?.trim() || "";
  const errorIdRaw = document.getElementById("supportTicketErrorIdV60")?.value || "";
  const notify = !!document.getElementById("supportTicketNotifyV60")?.checked;
  if(!message){ alert("Inserisci una descrizione del problema."); return; }
  try{
    const payload = {
      oggetto: subject,
      messaggio: message,
      notify_on_resolution: notify,
      tipo: errorIdRaw ? "errore_sistema" : "supporto",
      system_error_id: errorIdRaw ? parseInt(errorIdRaw) : null
    };
    const r = await api("/api/support/tickets", {method:"POST", body:JSON.stringify(payload)});
    closeSupportTicketModalV60();
    toast(`Ticket #${r.ticket?.id || ""} inviato al supporto.`);
  }catch(e){ alert(e.message || "Impossibile inviare il ticket."); }
}

function blockOperationalTabV49(name){
  if(isWorkspaceOperationalV49()) return false;
  if(!GF_OPERATIONAL_TABS_V49.has(name)) return false;
  showTab("dashboard");
  toast("Area operativa non ancora configurata. Completa prima profilo azienda e impostazioni.");
  return true;
}

const gfOriginalRenderOnboardingStatusV49 = window.renderOnboardingStatus;
window.renderOnboardingStatus = function(data){
  gfOriginalRenderOnboardingStatusV49(data);
  if(data && typeof data.workspace_operational !== "undefined"){
    applyWorkspaceStateV49(!!data.workspace_operational);
  }else if(data && typeof data.completed !== "undefined"){
    applyWorkspaceStateV49(!!data.completed);
  }
};

const gfOriginalSetSectorConfigV49 = window.setSectorConfigV47;
window.setSectorConfigV47 = function(data){
  gfOriginalSetSectorConfigV49(data);
  renderWorkspaceIntroV49();
};

const gfOriginalCheckLoginV49 = window.checkLogin;
window.checkLogin = async function(){
  await gfOriginalCheckLoginV49();
  if(currentSessionUser && typeof currentSessionUser.workspace_operational !== "undefined"){
    applyWorkspaceStateV49(!!currentSessionUser.workspace_operational);
  }
};


// -----------------------------------------------------------------------------
// v50/v51/v53/v54/v55 - Settori verticali operativi
// Distribuzione mantiene la Dashboard originale; Logistica, E-commerce, Food delivery
// e Farmaceutico/Sanitario hanno una Dashboard dedicata. Gli altri settori restano ancora nella Dashboard pulita.
// -----------------------------------------------------------------------------
const GF_SECTOR_OPERATIONAL_KEYS_V50 = new Set(["distribution", "logistics", "ecommerce", "food_delivery", "healthcare"]);
const GF_VERTICAL_LABELS_V51 = {
  logistics: {
    bodyClass: "sector-logistics-v50",
    dashboardTitle: "Dashboard logistica",
    dashboardSubtitle: "Panoramica di spedizioni, ritiri, consegne e tentativi dei corrieri.",
    newRoute: "+ Pianifica spedizioni",
    planning: "Pianificazione ritiri/consegne",
    customers: "Spedizioni / Destinatari",
    vehicles: "Mezzi",
    drivers: "Corrieri",
    history: "Storico spedizioni",
    reports: "Report logistici",
    chat: "Chat corrieri",
    integrations: "Integrazioni"
  },
  ecommerce: {
    bodyClass: "sector-ecommerce-v51",
    dashboardTitle: "Dashboard e-commerce",
    dashboardSubtitle: "Centro ordini per shop online, consegne proprie, tracking, contrassegni e resi.",
    newRoute: "+ Pianifica ordini",
    planning: "Giri consegna ordini",
    customers: "Ordini / Destinatari",
    vehicles: "Mezzi",
    drivers: "Corrieri",
    history: "Storico ordini",
    reports: "Report e-commerce",
    chat: "Chat corrieri",
    integrations: "Integrazioni"
  },
  food_delivery: {
    bodyClass: "sector-food-v53",
    dashboardTitle: "Dashboard food delivery",
    dashboardSubtitle: "Centro operativo per ordini food, rider, punti vendita, orari di ritiro e consegna.",
    newRoute: "+ Nuovo turno rider",
    planning: "Turni e consegne food",
    customers: "Ordini / Clienti finali",
    vehicles: "Mezzi rider",
    drivers: "Rider",
    history: "Storico ordini food",
    reports: "Report food delivery",
    chat: "Chat rider"
  },
  healthcare: {
    bodyClass: "sector-healthcare-v55",
    dashboardTitle: "Dashboard sanitario",
    dashboardSubtitle: "Centro operativo per consegne sanitarie, priorità, firma obbligatoria, tracciabilità e conformità.",
    newRoute: "+ Nuova consegna sanitaria",
    planning: "Pianificazione sanitaria",
    customers: "Punti consegna",
    vehicles: "Veicoli",
    drivers: "Operatori",
    history: "Storico consegne sanitarie",
    reports: "Report conformità",
    chat: "Chat operatori"
  }
};

function gfCurrentSectorKeyV50(){
  return (gfSectorConfigV47 && gfSectorConfigV47.key) ? gfSectorConfigV47.key : "other";
}
function gfSectorOperationalActiveV50(){
  return GF_SECTOR_OPERATIONAL_KEYS_V50.has(gfCurrentSectorKeyV50());
}
function gfIsLogisticsV50(){
  return gfCurrentSectorKeyV50() === "logistics";
}
function setNavTextV50(tab, text){
  const btn = document.querySelector(`.gf-sidebar__item[data-tab="${tab}"]`);
  if(!btn || !text) return;
  const label = btn.querySelector(":scope > span:not(.gf-sidebar__count)");
  if(label) label.textContent = text;
}
function gfVerticalLabelsV51(){
  return GF_VERTICAL_LABELS_V51[gfCurrentSectorKeyV50()] || null;
}
function applyLogisticsWorkspaceV50(){
  const labels = gfVerticalLabelsV51();
  const sectorNow = gfCurrentSectorKeyV50();
  document.body.classList.toggle("sector-logistics-v50", sectorNow === "logistics");
  document.body.classList.toggle("sector-ecommerce-v51", sectorNow === "ecommerce");
  document.body.classList.toggle("sector-food-v53", sectorNow === "food_delivery");
  document.body.classList.toggle("sector-healthcare-v55", sectorNow === "healthcare");
  document.querySelectorAll('[data-sector-only="ecommerce"]').forEach(el => {
    const show = sectorNow === "ecommerce" && isWorkspaceOperationalV49();
    el.classList.toggle("hidden", !show);
  });

  // Il vecchio riquadro di benvenuto non esiste più: restano le etichette del menu.
  if(labels){
    setNavTextV50("giro", labels.planning);
    setNavTextV50("clienti", labels.customers);
    setNavTextV50("mezzi", labels.vehicles);
    setNavTextV50("autisti", labels.drivers);
    setNavTextV50("storico", labels.history);
    setNavTextV50("report", labels.reports);
    setNavTextV50("chat-autisti", labels.chat);
    if(labels.integrations) setNavTextV50("integrations", labels.integrations);
    const agentBtn = document.querySelector('.gf-sidebar__item[data-tab="agenti"]');
    if(agentBtn) agentBtn.classList.add("gf-hidden");
  }else{
    const agentBtn = document.querySelector('.gf-sidebar__item[data-tab="agenti"]');
    if(agentBtn && isWorkspaceOperationalV49()) agentBtn.classList.remove("gf-hidden");
  }
  renderLogisticsDashboardV50();
}

function renderLogisticsDashboardV50(routes=[]){
  const host = document.getElementById("logisticsDashboardV50");
  if(!host) return;
  const sector = gfCurrentSectorKeyV50();
  if(sector !== "logistics" && sector !== "ecommerce" && sector !== "food_delivery" && sector !== "healthcare"){
    host.classList.add("hidden");
    host.innerHTML = "";
    return;
  }
  host.classList.remove("hidden");
  const today = todayIso();
  const list = Array.isArray(routes) ? routes : [];
  const todayRoutes = list.filter(r => r.data_giro === today);
  const activeRoutes = list.filter(r => r.status === "in_corso");
  const scheduled = list.filter(r => r.status === "programmato");
  const completed = todayRoutes.filter(r => r.status === "completato");
  const itemsToday = todayRoutes.reduce((sum,r)=>sum + Number(r.consegne_count || (r.consegne ? r.consegne.length : 0) || 0), 0);
  const missed = list.reduce((sum,r)=>sum + Number(r.missed_count || 0), 0);
  const vehiclesBusy = new Set(activeRoutes.map(r=>r.vehicle_id || r.vehicle_name).filter(Boolean)).size;
  const driversBusy = new Set(activeRoutes.map(r=>r.driver_id || r.driver_name).filter(Boolean)).size;


  // Stessi contenuti per settore; resa con i componenti del sistema (pannello, indicatori, elenco).
  const resources = `${driversBusy}/${vehiclesBusy}`;
  const verticals = {
    healthcare: {
      title: "Centro operativo sanitario",
      text: "Interfaccia dedicata a farmacie, laboratori, materiale sanitario e consegne tracciate: priorità, orari tassativi, firma obbligatoria, temperatura e conformità.",
      kpis: [["Consegne oggi", itemsToday, "Sanitarie pianificate"], ["In consegna", activeRoutes.length, "Operatori attivi"], ["Urgenti", scheduled.length, "Da avviare / assegnare"], ["Completate con firma", completed.length, "Prove consegna raccolte"], ["Non conformità", missed, "Da verificare"], ["Risorse in uso", resources, "Operatori / veicoli"]],
      modules: [["showTab('clienti')", "Punti consegna", "Farmacie, laboratori, referenti sanitari e destinatari autorizzati."], ["showTab('giro')", "Pianificazione sanitaria", "Priorità, orario tassativo, temperatura richiesta e firma obbligatoria."], ["openDashboardInProgressPage()", "Tracciabilità consegne", "Monitora consegne urgenti, tappe, firme, note e anomalie."], ["showHealthcareComplianceComingSoonV55()", "Conformità", "Area futura per temperatura, note conformità e controlli sanitari."], ["showTab('storico')", "Storico sanitario", "Consulta prove consegna, non conformità, urgenze e report."]]
    },
    food_delivery: {
      title: "Centro operativo food delivery",
      text: "Interfaccia dedicata a ristoranti, pizzerie, dark kitchen e servizi di consegna food: ordini, rider, punti vendita, orari di ritiro e consegna.",
      kpis: [["Ordini oggi", itemsToday, "Ordini food pianificati"], ["Turni attivi", activeRoutes.length, "Rider in consegna"], ["Da ritirare", scheduled.length, "Ordini pronti/programmati"], ["Completati oggi", completed.length, "Turni chiusi"], ["Ritardi / problemi", missed, "Da verificare"], ["Risorse in uso", resources, "Rider / mezzi"]],
      modules: [["showTab('clienti')", "Ordini e clienti finali", "Telefono, indirizzo, note cliente, prodotti e metodo pagamento."], ["showTab('giro')", "Turni e consegne food", "Assegna rider, punto vendita, orario ritiro e orario consegna."], ["openDashboardInProgressPage()", "Monitoraggio rider", "Segui ordini in corso, ritardi e consegne completate."], ["showFoodMenuComingSoonV53()", "Menu / Catalogo", "Area dedicata a prodotti, categorie, prezzi e disponibilità."], ["showTab('storico')", "Storico ordini food", "Consulta consegne, annullamenti, ritardi e report."]]
    },
    ecommerce: {
      title: "Centro operativo ordini",
      text: "Interfaccia dedicata a shop online e aziende che consegnano ordini con mezzi propri: ordini, tracking, contrassegni, resi e prove di consegna.",
      kpis: [["Ordini oggi", itemsToday, "Totale consegne pianificate"], ["In consegna", activeRoutes.length, "Giri ordini attivi"], ["Da programmare", scheduled.length, "Ordini/giri pronti"], ["Completati oggi", completed.length, "Giri chiusi"], ["Resi / problemi", missed, "Da verificare"], ["Risorse in uso", resources, "Corrieri / mezzi"]],
      modules: [["showTab('clienti')", "Ordini e destinatari", "Numero ordine, tracking, email cliente, contrassegno e indirizzo."], ["showTab('giro')", "Giri consegna ordini", "Assegna ordini, corriere, mezzo e fascia prevista."], ["openDashboardInProgressPage()", "Tracking operativo", "Segui ordini in consegna, firme, note e anomalie."], ["showTab('integrations')", "Integrazioni", "Shopify: integrazione in sviluppo, import automatico non ancora disponibile."], ["showTab('storico')", "Storico ordini e resi", "Consulta esiti, prove consegna e ordini non riusciti."]]
    },
    logistics: {
      title: "Centro operativo spedizioni",
      text: "Interfaccia dedicata a corrieri locali, logistica urbana, ultimo miglio, ritiri e consegne pacchi.",
      kpis: [["Spedizioni oggi", itemsToday, "Totale fermate pianificate"], ["Giri spedizioni attivi", activeRoutes.length, "Corrieri in consegna"], ["Programmate", scheduled.length, "Da avviare"], ["Completate oggi", completed.length, "Giri chiusi"], ["Tentativi falliti", missed, "Da controllare"], ["Risorse in uso", resources, "Corrieri / mezzi"]],
      modules: [["showTab('clienti')", "Spedizioni e destinatari", "Tracking, colli, peso, indirizzi e destinatari."], ["showTab('giro')", "Pianificazione ritiri/consegne", "Assegna corriere, mezzo e giro spedizioni."], ["openDashboardInProgressPage()", "Controllo consegne", "Stato in corso, tentativi falliti e firme."], ["showTab('storico')", "Storico spedizioni", "Consulta esiti, prove consegna e report."]]
    }
  };
  const v = verticals[sector] || verticals.logistics;
  host.innerHTML = `
    <section class="gf-panel" aria-labelledby="sectorDashboardTitle" data-sector-dashboard="${esc(sector)}">
      <header class="gf-panel__header">
        <div><p class="gf-kicker">Modulo verticale</p><h2 class="gf-panel__title" id="sectorDashboardTitle">${v.title}</h2><p class="gf-muted">${v.text}</p></div>
      </header>
      <div class="gf-panel__body gf-stack">
        <div class="gf-stat-strip">${v.kpis.map(([label, value, unit]) => `<div class="gf-stat-strip__cell"><span class="gf-stat-strip__label">${label}</span><strong class="gf-stat-strip__value">${esc(String(value))}</strong><small class="gf-stat-strip__unit">${unit}</small></div>`).join("")}</div>
        <div class="gf-grid" data-size="sm">${v.modules.map(([action, label, desc]) => `<div class="gf-panel"><button type="button" class="gf-list-item" onclick="${action}"><span class="gf-list-item__main"><strong>${label}</strong><small>${desc}</small></span></button></div>`).join("")}</div>
      </div>
    </section>
  `;
}

const gfOriginalApplyWorkspaceStateV50 = window.applyWorkspaceStateV49;
window.applyWorkspaceStateV49 = function(operational){
  const forceOperational = gfSectorOperationalActiveV50();
  gfOriginalApplyWorkspaceStateV50(forceOperational ? true : operational);
  applyLogisticsWorkspaceV50();
};

const gfOriginalSetSectorConfigV50 = window.setSectorConfigV47;
window.setSectorConfigV47 = function(data){
  gfOriginalSetSectorConfigV50(data);
  if(gfSectorOperationalActiveV50()){
    applyWorkspaceStateV49(true);
  }else{
    applyLogisticsWorkspaceV50();
  }
};


function showFoodMenuComingSoonV53(){
  alert("Modulo Menu / Catalogo in preparazione.\n\nPer il settore Food delivery inseriremo una sezione dedicata a prodotti, categorie, prezzi, disponibilità e composizione degli ordini food.");
}
window.showFoodMenuComingSoonV53 = showFoodMenuComingSoonV53;

// -----------------------------------------------------------------------------
// v52 - Sezione Integrazioni per E-commerce
// -----------------------------------------------------------------------------
function renderIntegrationsV52(){
  const tab=document.getElementById('tab-integrations');
  if(tab) tab.innerHTML='<section class="gf-panel"><div class="gf-panel__body"><h1 class="gf-title">Integrazioni · In sviluppo</h1><p>Il collegamento Shopify e l’importazione automatica degli ordini non sono ancora disponibili.</p><p>Puoi già importare i clienti da CSV o XLSX nella sezione Clienti.</p></div></section>';
}

function showShopifyComingSoonV52(action){
  const domain = document.getElementById("shopifyDomainV52")?.value?.trim() || "";
  if(action === "test" && !domain){
    alert("Inserisci prima il dominio Shopify, ad esempio nome-negozio.myshopify.com.\n\nIl collegamento reale sarà attivato nella prossima fase dell'integrazione.");
    return;
  }
  alert("Integrazione Shopify preparata.\n\nLa sezione è già presente nell'interfaccia e-commerce. Nel prossimo step collegheremo davvero le API Shopify per test connessione e import ordini.");
}

window.renderIntegrationsV52 = renderIntegrationsV52;
window.showShopifyComingSoonV52 = showShopifyComingSoonV52;

/* ==========================================================
   v62 - Mobile shell gestionale
   Mantiene tutte le funzioni desktop: il menu in basso contiene
   le azioni principali, il menu Altro espone tutte le sezioni.
========================================================== */
function isMobileViewportV62(){ return window.matchMedia && window.matchMedia('(max-width: 820px)').matches; }
// "Altro" apre la sidebar a scomparsa del layout base, che contiene tutte le sezioni.
function toggleMobileMoreMenuV62(){ window.GFShell?.open(); }
function closeMobileMoreMenuV62(){ window.GFShell?.open(false); }
function mobileGoTabV62(tab){
  closeMobileMoreMenuV62();
  if(typeof showTab === 'function') showTab(tab);
  setTimeout(syncMobileShellV62, 60);
}
function syncMobileShellV62(){
  try{
    const active=document.querySelector('.tab:not(.hidden)')?.id?.replace(/^tab-/,'') || document.querySelector('.gf-sidebar__item[aria-current="page"]')?.dataset?.tab || 'dashboard';
    const nav=document.getElementById('gfMobileBottomNavV62');
    if(!nav) return;
    nav.querySelectorAll('button').forEach(b=>b.removeAttribute('aria-current'));
    const direct=nav.querySelector(`button[data-mobile-tab="${active}"]`);
    if(direct) direct.setAttribute('aria-current','page');
    else if(['giro','dashboard-scheduled','dashboard-completed'].includes(active)) nav.querySelector('button.main')?.setAttribute('aria-current','page');
  }catch(e){ console.warn('syncMobileShellV62', e); }
}
// Sidebar: voci compatte fisse e gruppi aperti, senza barra di scorrimento. Il riquadro di upgrade ha una
// sola versione, compatta: si nasconde solo se nemmeno quella entra.
function sidebarFit(){
  const bar=document.querySelector('.gf-sidebar[data-sidebar-variant="structured"]');
  if(!bar || !bar.offsetHeight) return;
  const natural=()=>{
    const cs=getComputedStyle(bar);
    let total=parseFloat(cs.paddingTop)+parseFloat(cs.paddingBottom);
    for(const child of bar.children){
      const st=getComputedStyle(child);
      if(st.display==='none' || st.position==='fixed') continue;
      // Il margine superiore automatico (riquadro e piè di pagina) è spazio libero, non occupato.
      total+=child.offsetHeight+(parseFloat(st.marginBottom)||0);
    }
    return total;
  };
  const margin=12;
  for(const fit of ['yes','no']){
    bar.dataset.upgradeFit=fit;
    if(natural()+margin<=bar.clientHeight) return;
  }
}
(function initSidebarFit(){
  let timer=null;
  const schedule=()=>{ clearTimeout(timer); timer=setTimeout(sidebarFit,60); };
  window.addEventListener('resize',schedule);
  // Apertura o chiusura di un gruppo: ricalcolo immediato, così il riquadro non fa comparire lo scorrimento.
  document.addEventListener('toggle',e=>{ if(e.target.closest?.('.gf-sidebar')) sidebarFit(); },true);
  document.addEventListener('DOMContentLoaded',schedule);
  window.addEventListener('load',schedule);
  document.fonts?.ready?.then(schedule);
  window.GFSidebarFit=schedule;
})();
(function initMobileShellV62(){
  window.addEventListener('resize', syncMobileShellV62);
  document.addEventListener('DOMContentLoaded', syncMobileShellV62);
  setTimeout(syncMobileShellV62, 500);
})();

// v89.3 - salvataggio manuale della pagina Impostazioni
let gfSettingsDirtyV893=false;
// Conteggio "X di Y attive" nell'intestazione di ogni gruppo: contano solo gli interruttori utilizzabili.
function updateSettingsCountsV893(){
  document.querySelectorAll('[data-settings-count]').forEach(meta=>{
    const inputs=meta.dataset.settingsCount.split(' ').map(id=>document.getElementById(id)).filter(input=>input && !input.disabled);
    meta.textContent=inputs.length ? `${inputs.filter(input=>input.checked).length} di ${inputs.length} attive` : '';
  });
}
function markSettingsDirtyV893(){
  updateSettingsCountsV893();
  document.getElementById('settingsSaveBar')?.classList.remove('hidden');
  gfSettingsDirtyV893=true;
  const state=document.getElementById('settingsSaveState');
  const btn=document.getElementById('settingsSaveBtnV893');
  if(state) state.textContent='Modifiche non salvate.';
  if(btn) btn.disabled=false;
}
function markSettingsCleanV893(message='Impostazioni salvate.') {
  document.getElementById('settingsSaveBar')?.classList.add('hidden');
  gfSettingsDirtyV893=false;
  const state=document.getElementById('settingsSaveState');
  const btn=document.getElementById('settingsSaveBtnV893');
  if(state) state.textContent=message;
  if(btn) btn.disabled=true;
}
async function saveAllSettingsV893(){
  const btn=document.getElementById('settingsSaveBtnV893');
  const state=document.getElementById('settingsSaveState');
  if(!gfSettingsDirtyV893) return;
  if(btn){btn.disabled=true;btn.dataset.oldText=btn.textContent;btn.textContent='Salvataggio...';}
  if(state) state.textContent='Salvataggio impostazioni...';
  const features={
    has_time_windows:!!document.getElementById('featureTimeWindowsV89')?.checked,
    needs_photo_proof:planFeatureEnabled('has_photo_proof') && !!document.getElementById('featurePhotoProofV89')?.checked,
    needs_tail_lift:!!document.getElementById('featureTailLiftV89')?.checked,
    has_refrigerated_goods:!!document.getElementById('featureRefrigeratedV89')?.checked,
    unload_by_packages:!!document.getElementById('featureUnloadPackagesV89')?.checked,
    // Formula del tempo di scarico stimato dai colli.
    unload_base_min:Number(document.getElementById('unloadBaseMin')?.value),unload_seconds_per_package:Number(document.getElementById('unloadSecondsPerPackage')?.value)
  };
  const signature=planFeatureEnabled('has_delivery_signature') && !!document.getElementById('settingDeliverySignature')?.checked;
  try{
    await api('/api/company-profile',{method:'PUT',body:JSON.stringify(features)});
    settingsV41=await api('/api/settings',{method:'PUT',body:JSON.stringify({delivery_signature_enabled:signature,agents_enabled:!!document.getElementById('settingAgentsEnabled')?.checked})});
    gfUniversalFeaturesV891={...gfUniversalFeaturesV891,...features};
    applyUniversalFeaturesV891();
    markSettingsCleanV893('Impostazioni salvate e applicate.');
    await refreshAgentsFeature();
    toast('Impostazioni salvate.');
  }catch(e){
    gfSettingsDirtyV893=true;
    document.getElementById('settingsSaveBar')?.classList.remove('hidden');
    if(state) state.textContent='Errore salvataggio: '+e.message;
    if(btn) btn.disabled=false;
    alert(e.message||'Errore durante il salvataggio.');
  }finally{
    if(btn) btn.textContent=btn.dataset.oldText||'Salva modifiche';
  }
}
window.markSettingsDirtyV893=markSettingsDirtyV893;
window.saveAllSettingsV893=saveAllSettingsV893;

// -----------------------------------------------------------------------------
// v89 - GiroFacile universale per aziende che effettuano consegne
// Elimina la verticalizzazione visiva per settore mantenendo compatibilità dati.
// -----------------------------------------------------------------------------
let gfUniversalFeaturesV891={has_time_windows:true,needs_photo_proof:false,has_ztl:false,needs_tail_lift:false,has_refrigerated_goods:false};
function applyUniversalFeaturesV891(){
  const f=gfUniversalFeaturesV891;
  const root=document.documentElement;
  root.dataset.gfTimeWindows=f.has_time_windows?'on':'off';
  // ZTL solo come avviso automatico (16/11/2026): i campi «ZTL» da scegliere a mano restano nascosti.
  root.dataset.gfZtl='off';
  root.dataset.gfTailLift=f.needs_tail_lift?'on':'off';
  root.dataset.gfPhotoProof=f.needs_photo_proof && planFeatureEnabled('has_photo_proof')?'on':'off';
  root.dataset.gfRefrigerated=f.has_refrigerated_goods?'on':'off';

  // Pulisce filtri disattivati: una funzione OFF non deve continuare a influenzare le query.
  { ['pickZtl','customerFilterZtl'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';}); ['cZtl','dmZtl'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='false';}); }
  if(!f.needs_tail_lift){ ['pickSponda','customerFilterSponda'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';}); ['cSponda','dmSponda','vSponda'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='false';}); }

  const hint=document.querySelector('.customer-picker-panel .picker-header small');
  if(hint){
    const extras=[]; if(f.needs_tail_lift) extras.push('sponda');
    hint.textContent=extras.length ? `Usa i filtri per zona, ${extras.join(' o ')}` : 'Usa i filtri per zona';
  }
}
async function loadUniversalFeaturesV89(){
  try{
    const c=await api(window.GFCompanyAccess?.isCollaborator() && !GFCompanyAccess.can('company.read') ? '/api/collaborator/context' : '/api/company-profile');
    gfUniversalFeaturesV891={
      has_time_windows:c.has_time_windows !== false,
      needs_photo_proof:!!c.needs_photo_proof,
      has_ztl:!!c.has_ztl,
      needs_tail_lift:!!c.needs_tail_lift,
      has_refrigerated_goods:!!c.has_refrigerated_goods,
      unload_by_packages:!!c.unload_by_packages
    };
    const map={featureTimeWindowsV89:'has_time_windows',featurePhotoProofV89:'needs_photo_proof',featureTailLiftV89:'needs_tail_lift',featureRefrigeratedV89:'has_refrigerated_goods',featureUnloadPackagesV89:'unload_by_packages'};
    Object.entries(map).forEach(([id,key])=>{const el=document.getElementById(id);if(el)el.checked=!!gfUniversalFeaturesV891[key];});
    [['unloadBaseMin','unload_base_min'],['unloadSecondsPerPackage','unload_seconds_per_package']]
      .forEach(([id,key])=>{const el=document.getElementById(id);if(el&&c[key]!=null)el.value=c[key];});
    updateUnloadPreview();
    applyUniversalFeaturesV891();
    applyPlanFeatureControls();
    updateSettingsCountsV893();
  }catch(e){ console.warn('Funzionalità opzionali',e); }
}
async function saveUniversalFeaturesV89(){
  const state=document.getElementById('settingsSaveState'); if(state)state.textContent='Salvataggio funzionalità...';
  const payload={
    has_time_windows:!!document.getElementById('featureTimeWindowsV89')?.checked,
    needs_photo_proof:planFeatureEnabled('has_photo_proof') && !!document.getElementById('featurePhotoProofV89')?.checked,
    needs_tail_lift:!!document.getElementById('featureTailLiftV89')?.checked,
    has_refrigerated_goods:!!document.getElementById('featureRefrigeratedV89')?.checked,
    unload_by_packages:!!document.getElementById('featureUnloadPackagesV89')?.checked,
    unload_base_min:Number(document.getElementById('unloadBaseMin')?.value),unload_seconds_per_package:Number(document.getElementById('unloadSecondsPerPackage')?.value)
  };
  try{
    await api('/api/company-profile',{method:'PUT',body:JSON.stringify(payload)});
    gfUniversalFeaturesV891={...gfUniversalFeaturesV891,...payload};
    applyUniversalFeaturesV891();
    if(state)state.textContent='Funzionalità aggiornate.'; toast('Funzionalità salvate.');
  }catch(e){ if(state)state.textContent='Errore salvataggio: '+e.message; alert(e.message); }
}
// Tempo di scarico dai colli: mostra i valori solo a stima attiva e, sotto, quanto dura lo scarico
// per alcuni numeri di colli, ricalcolato a ogni cifra (stessa formula di unload_time.py).
const UNLOAD_EXAMPLE_PACKAGES=[1,10,30,60,120];
function unloadMinutesFor(packages,base,seconds){return Math.max(1,Math.ceil(base+packages*seconds/60));}
function updateUnloadPreview(){
  const on=!!document.getElementById('featureUnloadPackagesV89')?.checked;
  const box=document.getElementById('unloadRuleDetails');if(box)box.hidden=!on;
  const root=document.getElementById('unloadPreview');if(!root)return;
  const read=(id,fallback)=>{const el=document.getElementById(id),n=Number(el?.value);return el&&el.value!==''&&Number.isFinite(n)?n:fallback;};
  const base=read('unloadBaseMin',4),seconds=read('unloadSecondsPerPackage',15);
  const formula=document.getElementById('unloadPreviewFormula');
  if(formula)formula.textContent='Come cambia: '+base+' min + '+seconds+' secondi per ogni collo, arrotondato al minuto. Esempi:';
  root.innerHTML=UNLOAD_EXAMPLE_PACKAGES.map(n=>{
    const m=unloadMinutesFor(n,base,seconds);
    return '<div class="gf-stat-strip__cell"><span class="gf-stat-strip__label">'+n+(n===1?' collo':' colli')+'</span><strong class="gf-stat-strip__value">'+m+'</strong><small class="gf-stat-strip__unit">'
      +'min</small></div>';
  }).join('');
}
window.updateUnloadPreview=updateUnloadPreview;
window.applyUniversalFeaturesV891=applyUniversalFeaturesV891;
window.loadUniversalFeaturesV89=loadUniversalFeaturesV89;
window.saveUniversalFeaturesV89=saveUniversalFeaturesV89;

const gfApplyLogisticsLegacyV89=window.applyLogisticsWorkspaceV50;
window.applyLogisticsWorkspaceV50=function(){
  // Neutralizza classi/etichette verticali legacy.
  ['sector-logistics-v50','sector-ecommerce-v51','sector-food-v53','sector-healthcare-v55'].forEach(c=>document.body.classList.remove(c));
  document.querySelectorAll('[data-sector-only]').forEach(el=>{el.classList.add('hidden');});
  setNavTextV50('giro','Pianificazione'); setNavTextV50('clienti','Clienti'); setNavTextV50('mezzi','Mezzi'); setNavTextV50('autisti','Autisti'); setNavTextV50('storico','Storico'); setNavTextV50('report','Report'); setNavTextV50('chat-autisti','Chat autisti');
};

// La vecchia configurazione settore non deve più cambiare l'interfaccia.
const gfSetSectorLegacyV89=window.setSectorConfigV47;
window.setSectorConfigV47=function(data){ gfSetSectorLegacyV89(data); window.applyLogisticsWorkspaceV50(); };
