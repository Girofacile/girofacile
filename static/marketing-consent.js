/* Consenso ai cookie di marketing, pixel di Meta e tag di Google Ads (23/11/2026, finestra in fondo allo schermo
 * 29/11/2026, Google Ads 02/12/2026).
 *
 * Il pixel e il tag di Google Ads partono SOLO dopo «Accetta». Nessuna scelta salvata: sulle pagine pubbliche compare una
 * finestra in fondo allo schermo (la pagina sopra resta visibile: titolo e offerta si leggono)
 * che blocca la pagina finché non si sceglie «Accetta» o «Rifiuta» (niente X, Esc non la chiude).
 * «Rifiuta» resta sempre disponibile e il sito funziona lo stesso. Dal 05/12/2026 la finestra compare al primo
 * scorrimento della pagina, non all'arrivo: chi arriva vede subito titolo e pulsante principale.
 * Con data-gf-consent="passive" sullo <script> (pagina di accesso/area riservata) la finestra non compare
 * e non si registra la visita, tranne l'arrivo dopo l'iscrizione (/dashboard?registrazione=ok):
 * per chi ha accettato si registra quella visita, usata dalla conversione personalizzata di Meta.
 * Dal 05/12/2026 la finestra compare anche all'apertura della registrazione, se non c'è ancora una scelta:
 * chi clicca «Prova gratis» senza scorrere la landing sceglie prima di iscriversi, così l'iscrizione
 * può essere contata da Google Ads e da Meta.
 * Dal 15/12/2026 il modulo di iscrizione ha una casella facoltativa «Acconsento a comunicare a Meta la mia
 * iscrizione»: chi la spunta, anche se ha rifiutato i cookie, manda a Meta solo l'iscrizione (evento
 * CompleteRegistration e visita a /dashboard?registrazione=ok), non Google Ads né le altre visite. Gli eventi
 * del browser hanno lo stesso event_id di quelli inviati dal server: Meta li conta una volta sola.
 */
(function(){
  'use strict';
  const PIXEL_ID = '1444449421091767';
  const GOOGLE_ADS_ID = 'AW-18607070271';
  // Etichetta della conversione «Registrazione» (Google Ads → Obiettivi → Conversioni → Registrazione →
  // Origini dei dati → Gestisci → snippet evento, la parte dopo «AW-18607070271/»). Inserita il 03/12/2026.
  const GOOGLE_SIGNUP_LABEL = 'd133CLD5lMMdEL-4xahF';
  const KEY = 'gf_cookie_consent';
  const script = document.currentScript;
  const passive = script?.dataset.gfConsent === 'passive';
  let loaded = null;
  let googleLoaded = null;

  function read(){ try { return localStorage.getItem(KEY); } catch(_e) { return null; } }
  function write(value){ try { localStorage.setItem(KEY, value); } catch(_e) {} }

  // Codice ufficiale di Meta, caricato solo dopo il consenso.
  function loadPixel(){
    if(loaded) return loaded;
    loaded = new Promise(resolve => {
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
        n.callMethod.apply(n,arguments):n.queue.push(arguments)};
        if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
        n.queue=[];t=b.createElement(e);t.async=!0;
        t.src=v;t.onload=resolve;t.onerror=resolve;s=b.getElementsByTagName(e)[0];
        s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      window.fbq('init', PIXEL_ID);
    });
    return loaded;
  }

  // Codice ufficiale di Google (gtag.js), caricato solo dopo il consenso: per questo i consensi pubblicitari
  // partono già concessi. Google Analytics non è usato, quindi analytics_storage resta negato.
  function loadGoogle(){
    if(googleLoaded) return googleLoaded;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function(){ window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', {ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'denied'});
    window.gtag('js', new Date());
    window.gtag('config', GOOGLE_ADS_ID);
    googleLoaded = new Promise(resolve => {
      const tag = document.createElement('script');
      tag.async = true;
      tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + GOOGLE_ADS_ID;
      tag.onload = resolve; tag.onerror = resolve;
      document.head.appendChild(tag);
    });
    return googleLoaded;
  }

  const SIGNUP_PARAM = 'registrazione';
  // Codice dell'evento dell'iscrizione, dal modulo alla pagina dopo l'iscrizione (solo questa scheda).
  const SIGNUP_EVENT_KEY = 'gf_meta_signup_event';
  const SIGNUP_ALLOW_KEY = 'gf_meta_signup_consent';
  function signupEvent(){ try { return sessionStorage.getItem(SIGNUP_EVENT_KEY); } catch(_e) { return null; } }
  function signupAllowed(){ try { return sessionStorage.getItem(SIGNUP_ALLOW_KEY) === '1'; } catch(_e) { return false; } }
  function forgetSignup(){ try { sessionStorage.removeItem(SIGNUP_EVENT_KEY); sessionStorage.removeItem(SIGNUP_ALLOW_KEY); } catch(_e) {} }

  function closeBanner(){
    const box = document.getElementById('gfConsentBanner');
    if(!box) return;
    box.dataset.chosen = '1';
    if(box.open) box.close();
    box.remove();
  }
  function choose(value){
    write(value);
    closeBanner();
    if(value === 'accepted'){ loadPixel(); window.fbq('track', 'PageView'); loadGoogle(); }
  }
  function showBanner(){
    if(document.getElementById('gfConsentBanner')) return;
    const box = document.createElement('dialog');
    box.id = 'gfConsentBanner';
    box.className = 'gf-modal';
    box.dataset.position = 'bottom';
    box.setAttribute('aria-labelledby', 'gfConsentTitle');
    box.setAttribute('aria-describedby', 'gfConsentText');
    box.innerHTML = '<div class="gf-cookie"><img class="gf-cookie__icon" src="/static/cookie.svg" width="48" height="48" alt="">'
      + '<h2 class="gf-modal__title" id="gfConsentTitle">Usiamo i cookie</h2>'
      + '<p class="gf-text gf-muted gf-cookie__text" id="gfConsentText">Ci aiutano a migliorare il sito e a misurare le nostre pubblicità. '
      + 'Se rifiuti, il sito funziona lo stesso. <a href="/cookie-policy">Cookie Policy</a></p>'
      + '<div class="gf-cookie__actions"><button type="button" class="gf-button" data-variant="secondary" data-consent="rejected">Rifiuta</button>'
      + '<button type="button" class="gf-button" data-variant="primary" data-consent="accepted">Accetta</button></div></div>';
    box.addEventListener('click', event => {
      const button = event.target.closest('[data-consent]');
      if(button) choose(button.dataset.consent);
    });
    // Senza una scelta la finestra non si chiude: Esc viene ignorato e, se il browser la chiude lo stesso, si riapre.
    box.addEventListener('cancel', event => event.preventDefault());
    box.addEventListener('close', () => {
      if(!box.dataset.chosen && box.isConnected) setTimeout(() => { if(!box.dataset.chosen && box.isConnected && !box.open) box.showModal(); }, 0);
    });
    document.body.appendChild(box);
    box.showModal();
    // La selezione va sulla finestra, non sul primo link: niente riquadro blu su «Cookie Policy» all'apertura.
    box.tabIndex = -1;
    box.focus({preventScroll: true});
  }

  // Arrivo dopo l'iscrizione: la visita a /dashboard?registrazione=ok va a Meta e a Google Ads (solo con il consenso),
  // poi il tag sparisce dall'indirizzo, così un ricaricamento non conta una seconda iscrizione.
  function signupLanding(){
    const params = new URLSearchParams(location.search);
    if(!params.has(SIGNUP_PARAM)) return false;
    const clean = () => {
      const url = new URL(location.href);
      url.searchParams.delete(SIGNUP_PARAM);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    };
    const eventId = signupEvent();
    const options = eventId ? {eventID: eventId} : undefined;
    if(read() === 'accepted'){
      const google = loadGoogle();
      if(GOOGLE_SIGNUP_LABEL) window.gtag('event', 'conversion', {send_to: GOOGLE_ADS_ID + '/' + GOOGLE_SIGNUP_LABEL, value: 1.0, currency: 'EUR'});
      Promise.all([loadPixel(), google]).then(() => setTimeout(clean, 1500));
      window.fbq('track', 'PageView', {}, options);
    } else if(signupAllowed()){
      // Cookie rifiutati ma casella dell'iscrizione spuntata: solo questa visita va a Meta, niente Google Ads.
      loadPixel().then(() => setTimeout(clean, 1500));
      window.fbq('track', 'PageView', {}, options);
    } else clean();
    forgetSignup();
    return true;
  }

  window.GFMarketing = {
    // Evento esplicito (es. CompleteRegistration): parte solo con il consenso; al massimo 1 secondo di attesa.
    // Con options.allow (casella dell'iscrizione spuntata) parte anche senza i cookie accettati;
    // options.eventID è il codice condiviso con l'evento del server.
    track(event, params, options){
      if(read() !== 'accepted' && !options?.allow) return Promise.resolve(false);
      const extra = options?.eventID ? {eventID: options.eventID} : undefined;
      const ready = loadPixel().then(() => { window.fbq('track', event, params || {}, extra); return true; });
      return Promise.race([ready, new Promise(resolve => setTimeout(() => resolve(false), 1000))]);
    },
    // «Preferenze cookie» nel piè di pagina: si può cambiare idea in qualsiasi momento.
    openPreferences(){ showBanner(); },
    // Apertura della registrazione (toggleSignup): senza una scelta salvata compare la finestra dei cookie.
    askBeforeSignup(){ if(!read()) showBanner(); },
    // Iscrizione appena inviata: codice dell'evento e consenso della casella per la pagina successiva.
    rememberSignup(eventId, allow){
      try {
        if(eventId) sessionStorage.setItem(SIGNUP_EVENT_KEY, eventId);
        if(allow) sessionStorage.setItem(SIGNUP_ALLOW_KEY, '1'); else sessionStorage.removeItem(SIGNUP_ALLOW_KEY);
      } catch(_e) {}
    },
    consent: read
  };

  function start(){
    const choice = read();
    if(passive){
      signupLanding();
      // Registrazione già aperta prima che questo file fosse pronto (ordine di caricamento degli script).
      const signup = document.getElementById('signupPanel');
      if(!choice && signup && !signup.classList.contains('hidden')) showBanner();
      return;
    }
    if(choice === 'accepted'){ loadPixel(); window.fbq('track', 'PageView'); loadGoogle(); }
    else if(!choice) showOnFirstScroll();
  }
  // Senza una scelta la finestra compare al primo scorrimento (05/12/2026); subito se la pagina è già scorsa
  // (ricaricamento a metà pagina, link con #sezione). Prima della scelta nessun tag di marketing parte.
  function showOnFirstScroll(){
    if(window.scrollY > 0){ showBanner(); return; }
    const events = ['scroll', 'wheel', 'touchmove'];
    const once = () => {
      events.forEach(name => window.removeEventListener(name, once, {passive: true}));
      showBanner();
    };
    events.forEach(name => window.addEventListener(name, once, {passive: true}));
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
