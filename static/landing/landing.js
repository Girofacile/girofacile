/* GiroFacile · comportamenti della landing (stile «sito moderno», 17/11/2026).
   Comparsa delle sezioni, numeri che salgono, galleria dei piani con pallini e barra d'acquisto sul telefono.
   Tutto è facoltativo: senza JavaScript la pagina resta completa e leggibile. */
(function(){
  'use strict';
  const body = document.body;
  body.classList.add('gf-js');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function countUp(root){
    root.querySelectorAll('[data-count]').forEach(el => {
      const end = Number(el.dataset.count), t0 = performance.now(), dur = reduce ? 0 : 1400;
      if (!Number.isFinite(end)) return;
      const step = t => {
        const k = dur ? Math.min(1, (t - t0) / dur) : 1;
        el.textContent = Math.round(end * (1 - Math.pow(1 - k, 3))).toLocaleString('it-IT');
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }
  const reveal = 'IntersectionObserver' in window ? new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-visible'); countUp(entry.target); reveal.unobserve(entry.target);
  }), {threshold: .15}) : null;
  document.querySelectorAll('[data-reveal]').forEach(el => reveal ? reveal.observe(el) : (el.classList.add('is-visible'), countUp(el)));

  /* Galleria: pallini creati in base alle schede e partenza dalla scheda consigliata. */
  document.querySelectorAll('.gf-snap').forEach(snap => {
    const dots = document.querySelector(`[data-dots="${snap.id}"]`);
    const cards = [...snap.children];
    if (dots) dots.innerHTML = cards.map(() => '<i></i>').join('');
    const sync = () => {
      const width = snap.scrollWidth / Math.max(cards.length, 1);
      const index = Math.round(snap.scrollLeft / width);
      dots?.querySelectorAll('i').forEach((dot, k) => dot.classList.toggle('is-active', k === index));
    };
    snap.addEventListener('scroll', sync, {passive: true});
    const start = cards.findIndex(card => card.dataset.recommended === 'true');
    requestAnimationFrame(() => {
      const card = cards[start > -1 ? start : 0];
      if (card && snap.scrollWidth > snap.clientWidth) snap.scrollLeft = card.offsetLeft - snap.offsetLeft - (snap.clientWidth - card.clientWidth) / 2;
      sync();
    });
  });

  /* Clic su un annuncio Meta (?fbclid=… nell'indirizzo): il codice passa nel link all'iscrizione, così con la
     casella del consenso spuntata Meta collega l'iscrizione all'annuncio (15/12/2026). Non si salva nulla. */
  const fbclid = new URLSearchParams(location.search).get('fbclid');
  if (fbclid) document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href*="/login"]');
    if (!link) return;
    const url = new URL(link.getAttribute('href'), location.href);
    if (url.pathname !== '/login' || url.searchParams.has('fbclid')) return;
    url.searchParams.set('fbclid', fbclid.slice(0, 400));
    link.setAttribute('href', url.origin === location.origin ? url.pathname + url.search + url.hash : url.href);
  }, true);
})();
