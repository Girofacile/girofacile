/* Anteprime della home su telefono: solo il cambio di scheda (programmati, completati, mezzi, autisti). */
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-tabs] .gf-segmented [data-tab]');
  if(!button)return;
  const panel=button.closest('[data-tabs]');
  panel.querySelectorAll('.gf-segmented [data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  panel.querySelectorAll('[data-tab-panel]').forEach(p=>p.classList.toggle('gf-hidden',p.dataset.tabPanel!==button.dataset.tab));
});
