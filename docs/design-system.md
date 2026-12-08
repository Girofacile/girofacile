# Design System GiroFacile

## Architettura e perimetro

GiroFacile usa **FastAPI con HTML statico e JavaScript**, non Flask/Jinja.
Il sistema migliora gli stessi documenti, conservando endpoint, ID, handler,
permessi e flussi. Non introduce un secondo frontend o un framework e non
modifica database, prezzi, quote, Stripe, email o algoritmo di ottimizzazione.

| Asset condiviso | Responsabilità |
| --- | --- |
| `static/design-system/theme.css` | **Unica fonte** di colori, font, dimensioni del testo, spaziature, bordi, ombre, controlli, misure del layout e breakpoint |
| `components.css` | Componenti riutilizzabili, varianti, focus, disabled e liste responsive |
| `layout.css` | Layout base condiviso (`.gf-shell`), più gli adattatori di sidebar e topbar esistenti |
| `shell.js` | Costruisce sidebar e intestazione del layout base con il menu standard |
| `workspace.css` | Solo adattatori dei moduli condivisi con i portali (riepilogo percorso, uso mezzi elettrici, tracking cliente) |
| `portals.css` | Mobile, autista, operatore, agente, login/setup, tracking, sito e documenti |
| `design-system.js` | Miglioramenti di presentazione e helper DOM sicuri |

I documenti dichiarano `data-gf-surface` sul body. Gli adattatori sono limitati
alla superficie interessata.

### Gestionale (Dashboard e Super Admin) dopo la pulizia di ottobre 2026

La vecchia interfaccia è stata eliminata: niente più `reference-*.css`,
`unified.css`, `sidebar-unified.css`, `tokens.css` né fogli per singola sezione.
Nella Dashboard restano, oltre ai fogli del sistema, solo:

- `dashboard/css/core.css`: stati di visibilità comandati dal JS (`.hidden`,
  funzionalità disattivate, permessi del collaboratore), pulsanti `btn-secondary` /
  `btn-mini` generati dai moduli condivisi, grafici SVG del Report;
- `dashboard-real-map.css`, `in-progress-reference.css`, `live-gps.css`,
  `fleet-review.css`: segnaposto e controlli delle mappe Leaflet (in `fleet-review.css` anche
  l'evidenza della riga su cui si rilascia una fermata trascinata);
- `company.css`: anteprima del colore del brand nella pagina Azienda;
- `electric-vehicles.css`: condiviso con il portale mobile.

Mappe, grafici e anteprima del brand sono in attesa dei componenti proposti per il
catalogo; tutti i fogli usano solo variabili di `theme.css`.

## Analisi iniziale

Il riferimento analizzato è `cd12980fe06c377ee5af69f0eb543c67a4080784`.
`core.css` contiene 4.597 righe di revisioni sovrapposte, 203 colori hex,
52 gradienti e 211 dichiarazioni important. Il tema `management.css` escludeva
Dashboard, Clienti, Azienda e Depositi. Le pagine avevano titoli da 30 a 40 px,
controlli da 33 a 51 px e raggi/ombre propri. Mobile, portali, Super Admin,
tracking, sito e documenti legali adottavano altre palette.

Gli ID e gli eventi delle directory sono usati da JS e test: importarli in un
nuovo frontend avrebbe aumentato il rischio. Si è scelto un contratto comune,
con adattatori centrali per il markup esistente e miglioramento delle tabelle
generate dai moduli attuali.

## Token e regole

Riferimento: la Dashboard. Blu principale `--gf-color-primary` (`#1665ff`),
sidebar blu notte `--gf-color-nav` (`#0f2250`), sfondo `#edf0f6`, superfici
bianche, testo `#16213a`. Verde significa successo/attivo/completato; ambra
avviso/programmato; rosso problema/errore/eliminazione; blu informazione/in
corso; grigio bozza. ZTL usa i toni di avviso, la sponda quelli informativi.
Titoli in Bricolage Grotesque, testo in IBM Plex Sans; testo base 14 px,
titolo di pagina 28 px. Raggi 9, 10, 12 e 16 px, ombre leggere. Controlli
40 px, target touch 44 px. La preferenza `prefers-reduced-motion` è rispettata.
I valori sono in `theme.css`: altrove si usano solo le variabili.

Breakpoint comuni: 640, 768, 1024, 1440 px. Le media query ripetono i valori
documentati perché le variabili CSS non possono sostituire le condizioni.
Il passaggio della navigazione gestionale/Super Admin a 820 px rimane una
compatibilità esplicita con i controlli esistenti, senza riscrivere la
navigazione applicativa.

Usare `var(--gf-...)` per nuove decisioni grafiche. Le vecchie variabili sono
alias dei token comuni. La geometria specifica può restare nel modulo di
pagina; l'aspetto di un componente deve cambiare nel foglio condiviso.

## Componenti

| Componente | Contratto |
| --- | --- |
| Button | `.gf-button`, `data-variant="primary\|secondary\|ghost\|danger"` |
| Input/select/textarea | `.gf-input`, `.gf-select`, `.gf-textarea`; label associata |
| Switch/checkbox | `.gf-switch` con checkbox nativa `role="switch"`; stati/focus nativi |
| Badge | `.gf-badge`, `data-status="success\|warning\|danger\|info\|neutral"` |
| Card | `.gf-card`, `data-variant="standard\|stat\|action\|info\|warning\|choice"`; `button.gf-card` è cliccabile; `choice` = scelta grande con `.gf-card__icon` (sempre affiancata) |
| Stat card | `.gf-stat` |
| Table/lista mobile | `.gf-table`, `data-gf-responsive="cards"`, celle `data-label` |
| Modal | `dialog.gf-dialog`; gli overlay legacy conservano il loro box a schermo intero |
| Dropdown | `details.gf-dropdown` con summary accessibile |
| Tendina | ogni `select.gf-select` (una scelta): con mouse o trackpad si apre `.gf-listbox` di `design-system.js` al posto dell’elenco del browser. Le voci «nome — dettaglio» mostrano il dettaglio sotto il nome; «disponibile», «già nel mezzo N», «non disponibile: …» diventano un `gf-badge`; voci `disabled` in grigio; ricerca da 9 voci. La select resta la fonte del valore (eventi `input` e `change`). Sui telefoni resta il selettore nativo; `data-gf-native` la esclude |
| Finestra a schede (versione B, 8 novembre 2026) | `[data-gf-form-tabs]` con `.gf-tabs` di `button[data-gf-tab]` e pannelli `[data-gf-tab-panel]`. Campi obbligatori: `required` sul campo e `.gf-field__required` («*») nell'etichetta. `GFFormTabs.check(finestra)` (design-system.js) apre la prima scheda con campi mancanti, segna con «!» le schede incomplete, mette il cursore sul campo; alla chiusura la finestra torna alla prima scheda. Usata in creazione mezzo, autista, cliente, agente e collaboratore; finestre centrali, larghezza standard. |
| Pagination/tabs | `.gf-pagination`, `.gf-tabs`; stato e ruoli espliciti |
| Toolbar/filters/search | `.gf-toolbar`, `.gf-search` |
| Empty/loading | `.gf-empty`, `.gf-loading[role="status"]` |
| Alert/toast | `.gf-alert[data-status]`, `.gf-toast[role="status"]`; `info` è una riga di testo grigio senza riquadro (dal 12/11/2026); dal 23/11/2026 `warning` è un riquadro ambra tenue senza bordo con «!» in un cerchio bianco (stile A3); `success` e `danger` restano riquadri; nei portali gli errori di convalida usano `.gf-alert[data-status="danger"][data-portal-notice]` dentro la finestra aperta, al posto degli avvisi del browser |
| Page header | `.gf-page-header`: titolo, descrizione e azione principale |
| Disposizione | `.gf-stack[data-gap]`, `.gf-cluster[data-justify]`, `.gf-grid[data-cols="2\|3\|4\|7\|main-side"]` (7: una colonna per giorno della settimana) |
| Testo | `.gf-title`, `.gf-subtitle`, `.gf-text`, `.gf-muted`, `.gf-kicker` |
| Pulsanti extra | `data-variant="link"`, `data-size="sm"`, `.gf-icon-button`, `.gf-avatar` (con `data-tone="1…6"`: un colore stabile per elemento, es. ogni cliente) |
| Pannello | `.gf-panel` con `__header`, `__title`, `__meta`, `__body`, `__footer`; righe `.gf-list-item` (`[data-align="top"]`: testo su più righe e badge sempre in alto a destra, senza andare a capo; `[data-status="danger"]`, anche su `.gf-table tr`: elemento annullato, rosso e sbiadito, es. giro annullato nei Giri programmati) |
| Numeri del giorno | `.gf-stat-strip` con celle `__cell`, `__label`, `__value`, `__unit` |
| Numeri scorrevoli (approvati l'8 dicembre 2026) | `.gf-stat-strip[data-scroll]`: sotto i 640 px le voci restano in una riga e si scorrono col dito (se ne vedono due e mezza); con `data-icons="side"` icona e numero in alto, spiegazione sotto. Per la dashboard su telefono. |
| Barra in basso a voci uguali e pannello dal basso (approvati l'8 dicembre 2026) | `.gf-bottom-nav[data-layout="even"]`: cinque voci uguali senza pulsante centrale; una voce che apre un gruppo ha `aria-haspopup="dialog"` e `aria-expanded`. Il gruppo si apre in `.gf-overlay[data-position="bottom"]` con `.gf-modal[data-sheet]` (maniglia `.gf-modal__handle`, al massimo 4/5 dello schermo, voci `.gf-list-item` oppure riquadri `button.gf-card` in `.gf-grid[data-cols="2"]`, due colonne anche sul telefono). Per la dashboard su telefono. Con `data-tone="nav"` (in `layout.css`) sotto i 1024 px `.gf-header` diventa blu notte e fissa in alto, `.gf-bottom-nav` blu notte attaccata al fondo dello schermo e `.gf-modal[data-sheet]` blu con le voci come nel menu laterale, la card `.gf-sidebar-upgrade` e il piè di pagina `.gf-sidebar__footer`. Nell'intestazione blu il marchio è `.gf-sidebar__brand.gf-header__brand` (nascosto sul computer), il pulsante del menu laterale sparisce e le azioni della pagina (`.gf-header__actions`) vanno su una seconda riga solo se ce ne sono di visibili; le notifiche stanno fuori da `.gf-header__actions`, accanto all'account. Nella dashboard le voci dei pannelli si leggono dal menu laterale (`static/dashboard/js/dashboard-mobile.js`), così permessi e contatori restano gli stessi del computer. |
| Barra dei numeri con icone | `.gf-stat-strip[data-icons="side"]` + `.gf-stat-strip__icon` (con `data-tone` da 1 a 6 oppure `neutral`) come primo elemento di ogni voce; `data-kind="text"` sul valore testuale. Giri e anagrafiche blu (1), in corso verde acqua (2), completati e disponibili viola (3), persone e attese arancio (5), mezzi e dati di servizio grigio (neutral). Usata in Dashboard, Ordini, Clienti, Collaboratori, Agenti, Depositi, Mezzi e Autisti. |
| Barra a larghezze diverse | `.gf-stat-strip[data-fit]`: le voci si dividono lo spazio; `data-size="sm"` su una voce la rende più stretta (es. Fermate, solo un numero). Su smartphone torna la griglia a due colonne. Usata nel dettaglio del giro programmato. |
| Barra flottante di salvataggio/selezione | `.gf-savebar[data-floating]`: compare dal basso, scura, con le azioni (Annulla/Salva, Deseleziona/Vai alla pianificazione). Usata in Profilo azienda, Impostazioni, revisione flotta, selezione Clienti e Ordini. I menu interni si aprono verso l'alto. |
| Campi | `.gf-form-grid`, `.gf-field` (`__label`, `__hint`, `__error`, `[data-invalid]`; per un campo `required` vuoto `design-system.js` mette `data-invalid` e la scritta rossa «Campo obbligatorio» al posto del fumetto del browser), `.gf-fieldset`, `.gf-check`, `.gf-form-actions` |
| Mappa + fermate | `.gf-route-panel` (`__map`, `__canvas`, `__detail`, `__footer`), `.gf-route-map__*`, `.gf-crew`, `.gf-progress`, `.gf-stop-list` / `.gf-stop.is-done\|is-miss\|is-next` |
| Avviso con azione | `.gf-notice` con `__icon`, `__body`, `__title`, `__text` e un `.gf-button` (23/11/2026, stile A3): per limiti del piano e cose da sistemare, in alto nella pagina; su telefono il pulsante va sotto il testo |
| Avvisi operativi | `.gf-alert[data-kind="ztl\|tail-lift"]` con `__icon`, `__title`, `__text`; badge `.gf-badge[data-kind]` |
| Filtri | `.gf-filters` con campi `.gf-field` e `.gf-chip[aria-pressed]` |
| Vista elenco / schede | `.gf-segmented[data-variant="view"]` con due `button[aria-pressed]` a sola icona: stesso bordo, altezza e angoli di `.gf-button`, la voce scelta in grigio (niente blu) |
| Layout base esteso | `.gf-sidebar__count`, `.gf-notifications` (+ `__panel`, `.gf-notification[data-unread]`), `.gf-bottom-nav` (`__item`, `[data-primary]`), `.gf-header__back`, `.gf-savebar`, `.gf-sidebar-upgrade` (versione unica compatta: `__action`, il pulsante che è tutta la card, con `__icon`, `__title` «Passa a … ›» e `__text` su due righe letta per intero; in fondo alla sidebar, ha posto anche con tutti i gruppi aperti e le voci Giri in bozza e Giri programmati; nascosta con Pro, per i collaboratori e, solo se nemmeno così entra, con `.gf-sidebar[data-upgrade-fit="no"]`) |
| Finestre | `.gf-overlay` (`[data-position="side"]` per il pannello laterale, `[data-position="bottom"]` per la finestra in fondo allo schermo, anche su `dialog.gf-modal`) con `.gf-modal` (`__header`, `__title`, `__body`, `__footer`, `[data-size="lg"]`). Consenso cookie delle pagine pubbliche (29/11/2026): `dialog.gf-modal[data-position="bottom"]` con `.gf-cookie` (`__icon`: immagine `static/cookie.svg`, biscotto disegnato da noi e uguale su ogni dispositivo, `.gf-modal__title`, `__text`, `__actions` con «Rifiuta» e «Accetta» grandi uguali), scelta obbligatoria, in `static/marketing-consent.js` |
| Dati | `.gf-details` (`[data-layout="rows"]`), `.gf-setting` (`__copy`, `__control`), `.gf-stat-card` (`__icon[data-tone]`, `__label`, `__value`, `__change[data-trend]`), `.gf-bar-chart` |
| Grafici (approvati il 10 novembre 2026, pagina Report) | Tinte `--gf-chart-1…8` in ordine fisso (blu, arancio, acqua, giallo, rosa, verde, viola, rosso), più `--gf-chart-grid`, `--gf-chart-axis`, `--gf-chart-rail`; un elemento le usa con `data-tone="1…8"`. Il colore segue l'elemento, oltre l'ottava voce si raggruppa in «Altri»; acqua, giallo e rosa hanno poco contrasto sul bianco, quindi il valore è sempre scritto accanto. `.gf-chart` (`__head`, `__title`, `__sub`, `__canvas`, `__legend[data-layout="list"]`, `__swatch[data-tone]`, `__split` per la legenda accanto, `[data-shape="round"|"gauge"]`) disegnato da `static/design-system/charts.js` con `GFCharts.draw(contenitore, tipo, dati)`: `donut`, `pie`, `ring`, `gauge`, `columns` (anche un colore per colonna), `area`, `spark`. Una sola scala per grafico, dettaglio al passaggio del mouse, legenda con valore e percentuale. `.gf-stat-card[data-tone]` colorata con `__dot` e `__chart` (`data-place="side"` anello a sinistra, `"end"` mini andamento a destra, `"bottom"` mini andamento sotto); `.gf-bar-chart__fill[data-tone="1…8"]`; `.gf-cellbar` per la barra in una cella di tabella. `.gf-segmented`: selettore a pillola con pulsanti `aria-pressed` (periodo del Report, misura di un grafico), quello scelto in blu; una voce può essere un `details.gf-dropdown` che apre un riquadro (`[data-gf-menu][data-align="start"].gf-stack`, es. «Personalizzato» con le date), evidenziata con `[data-active]`. |
| Settimana dei giri (aspetto approvato il 4 novembre 2026) | `.gf-grid[data-cols="7"]` di `.gf-panel` (`[data-day="weekend"]` per sabato e domenica). Intestazione `.gf-day-head` (`__weekday`, `__number`, conteggio `.gf-badge` grigio, azzurro sul giorno scelto; pulsante con `aria-pressed`): il colore segue il giorno scelto; oggi ha solo il numero in rosso (`[aria-current="date"]`), senza scritta, così il riquadro resta alto come gli altri. Giri come `.gf-list-item` (orario · autista, mezzo, fermate), al massimo 3; `.gf-panel__footer` con «Mostra di più». Giorno vuoto: `.gf-empty` con `.gf-empty__icon` e, da oggi in poi, «Pianifica giro» (`DASH_WEEK_PLAN_BUTTON`, anche nello Storico). Annullati solo nella tabella del giorno (badge rosso se il giorno ha soltanto annullati). Usata in Giri programmati e Storico; HTML generato da `dashWeekColumn` in `core.js`. |
| Barre di scorrimento (approvate il 1° novembre 2026) | In `components.css`, per la pagina e per ogni area che scorre nelle pagine con `body[data-gf-surface]`: barra sottile `--gf-color-scrollbar` (grigio a metà tra bordi e testi secondari, `--gf-color-scrollbar-hover` al passaggio del mouse), piccole frecce dello stesso grigio `--gf-color-scrollbar-arrow` sopra e sotto (a sinistra e a destra in orizzontale), disegnate con `conic-gradient`. Nella sidebar scura barra e frecce chiare semitrasparenti. In Firefox barra grigia senza frecce (`scrollbar-color`, solo dove `::-webkit-scrollbar` non esiste, perché in Chrome lo annullerebbe). Non impostare `scrollbar-color`/`scrollbar-width` altrove. |
| Schermata di attesa (approvata il 1° novembre 2026) | `.gf-wait` (velo chiaro sfocato a tutto schermo, sidebar compresa) con `__card` e `.gf-loader` (`__art` con il logo GiroFacile che si disegna, `.gf-anim-logo__*`; `__title`, `__message`, `__bar` senza percentuale, `__hint`). Si apre solo con `GFDesignSystem.showWait({title, messages, hint, minMs, slowMs})`, che rende `inert` il gestionale sotto e restituisce `close()` (attende il minimo di 2 secondi) e `dispose()`. Usata per calcolo del giro singolo e multimezzo, ricalcolo e conferma della suddivisione; titolo e frasi riportano il numero reale di mezzi o giri. |
| Flussi | `.gf-steps` / `.gf-step.is-done\|[aria-current="step"]`, `.gf-chat` + `.gf-message[data-from="me"]`, `.gf-upload` |
| Guida in sovrapposizione (tutor del primo giro, approvata il 29 ottobre 2026) | `.gf-coach` con tre popover: `__bar` (avanzamento verde in basso a sinistra, `.gf-coach__segments` con `span.is-done` / `[aria-current="step"]`), `__tip` (fumetto verde con freccia: `__kicker`, `__title`, `__text`, `__actions` con `__link` («Esci», a sinistra) e `__button` («Avanti», bianco, a destra); `data-placement="bottom|bottom-end|top|top-end|right|left"`; `[data-modal]` nasconde le azioni dentro una finestra modale) e `__spot` (riquadro attorno all'elemento). L'elemento da usare riceve `[data-gf-tutor-target]` e fumetto e riquadro vi si agganciano con CSS anchor positioning; senza supporto il fumetto resta in basso a destra. `[data-embedded]` mostra fumetto e barra nel flusso (catalogo). Logica in `static/dashboard/js/tutor.js`, stato in `/api/onboarding/tutor`. |
| Accesso e avvisi | `.gf-auth` (`__aside`, `__main`, `__card`; resta invisibile finché il body ha `data-gf-auth="checking"`); `.gf-auth[data-backdrop]` per la pagina di accesso con sfondo decorativo (`__backdrop`, `__route`, `__top`, `__stage`, `__pitch[data-on="surface"]`, `__footer`; la griglia di `__backdrop` si anima con onde di luce, ferma con la riduzione del movimento), `.gf-banner`, `.gf-hidden`. Avvisi della piattaforma e pagina di manutenzione: `static/design-system/platform-notices.js` (usa `.gf-banner` e `dialog.gf-modal` con `.gf-empty`), da includere in ogni pagina di aziende, autisti, agenti e collaboratori Sotto i 640 px (variante A «Tutto blu», 28/11/2026) lo sfondo blu animato copre tutto lo schermo e il riquadro è largo quasi quanto il telefono, con campi da dito e passaggi della registrazione in una riga di numeri. |
| Home della dashboard su telefono (approvati l’8 dicembre 2026, variante C) | `.gf-quick-actions` + `.gf-quick-action` (`__icon`, `[data-primary]`: pulsanti rotondi con etichetta), `.gf-tiles` (due colonne, `[data-span="2"]` a tutta larghezza), `.gf-resource-tile` (`__icon`, `__value` con `small` per il totale, `__label`, `__text`, `__dots` con un `li` per ogni mezzo o autista e `data-state="busy\|off\|warning"`; `data-tone="info\|warning\|violet"`, `data-layout="wide"`), `.gf-ring` (anello SVG con `pathLength="100"`, `data-size="lg"`), `.gf-day-strip` (`__day[aria-pressed]` con `small` giorno, `strong` numero, `span` conteggio), `.gf-section-title` (`h2` e collegamento). Usati dalla home in `static/dashboard/index.html` sotto i 768 px e riempiti da `static/dashboard/js/dashboard-mobile.js`. |
| Elenchi su telefono (approvati l’8 dicembre 2026, Ordini variante A) | `.gf-search-pill` (lente, `input` e `.gf-icon-button` dei filtri con `data-count`), `.gf-chip-scroll` (pillole `.gf-chip` in una riga che si scorre), `.gf-order-list` + `.gf-order-card` (`__check` con la casella vera e lo `span` della spunta, `.gf-avatar` con le iniziali, `__main` pulsante con `strong`, `small` e `__tags`, `__side` con la freccia; `[data-selected]`), `.gf-fab` (pulsante «+» fisso sopra il menu in basso, `[hidden]`). Usati dalla pagina Ordini in `static/dashboard/index.html` sotto i 768 px e riempiti da `static/dashboard/js/orders-mobile.js`. |
| Sito pubblico (landing, approvati il 28 ottobre 2026) | `.gf-site-header` (`__inner`, `__brand`, `__nav`, `__actions`; fino a 360 px le azioni `ghost` si nascondono e il nome si accorcia), `.gf-section` (`[data-tone="subtle\|nav"]`, `__inner`, `__head[data-align="center"]`), `.gf-hero` (`__title` con `--gf-font-hero`, `__accent`, `__lead`, `__actions`, `__note`), `.gf-signup` (email + pulsante), `.gf-showcase` (schermata del gestionale incorniciata: `__bar`, `__address`, `__nav`, `__item`, `__main`), `.gf-trust`, `.gf-figures` (numeri grandi, solo dati reali), `.gf-quote` + `.gf-stars` / `.gf-rating` (solo recensioni reali), `.gf-map-pin` per la mappa reale Leaflet (`.gf-route-panel__canvas[data-map]`), `.gf-site-footer`. La landing (`static/landing/index.html`) usa solo questi componenti, senza CSS di pagina; le mappe sono disegnate da `static/landing/landing-maps.js` con percorsi stradali salvati nel file. |
| Sito pubblico «moderno» (landing, approvati il 17 novembre 2026) | `.gf-glow` (sezione scura con griglia luminosa e luce blu), `.gf-gradient-text` (parola con riflesso), `.gf-hero-split` (apertura su due colonne dal computer), `[data-width="wide"]` su `.gf-section__inner` / `.gf-site-header__inner` / `.gf-site-footer__inner` (fino a 1,3 × larghezza contenuto), `.gf-mockup` + `__screen` (prodotto inclinato, con `.gf-showcase` e `.gf-phone`), `.gf-phone` (`__screen`, `__notch`), `.gf-marquee` (`__track`, contenuto ripetuto due volte), `.gf-bento` (`[data-span="1"]`) con `.gf-photo-tile` (foto + testo sopra) e `.gf-tile`, `.gf-bignum`, `.gf-snap` + `.gf-snap-dots` (galleria col dito, griglia a 3 colonne dal computer), `.gf-accordion` (`details`/`summary`), `.gf-buybar` (barra d’acquisto fissa, solo telefono; tolta dalla landing il 30/11/2026, resta disponibile), `[data-rise]` / `[data-reveal]` (comparsa). Comportamenti in `static/landing/landing.js`; foto in `static/landing/foto/` (Unsplash License). Rispettano «riduci movimento». |

`GFDesignSystem` espone `enhance`, `breakpoints`, `announce`,
`createButton`, `createBadge`, `createEmptyState`, `createLoading` e
`pageHeader`. Gli helper restituiscono nodi e inseriscono testi con
`textContent`; non fanno richieste, navigazione, persistenza o operazioni
di business. Il runtime osserva il markup dinamico senza sostituire i renderer
delle funzionalità. Mantiene stato disabled, validazione e handler.

Le tabelle di consultazione compatibili diventano liste etichettate sotto
640 px, conservando dati e azioni. Tabelle di pianificazione interattive,
celle unite e componenti specializzati mantengono lo scorrimento locale.
Mappe, firma e canvas mantengono struttura e dimensioni necessarie.

## Migrazione e informazioni

Dashboard e Clienti sono le prime pagine pilota. Il sistema si applica anche
a Pianificazione/Anteprima, Giri programmati/in corso/completati, Mezzi, Autisti,
Depositi, Agenti, storico, report/POD, impostazioni, account, piani e fatturazione.
Gli stessi asset sono integrati nelle 18 pagine HTML esistenti dei vari portali.

Il KPI Clienti attivi replica esattamente Totale clienti nel renderer corrente:
la card duplicata è nascosta conservando ID e aggiornamento; sono visibili le
tre misure distinte. Le descrizioni utili restano disponibili anche su mobile.
Link, tab legacy e funzionalità operative non vengono rimossi o riattivati.

La precedente politica di pixel identici per quattro pagine era riferita al
restyling precedente: questa richiesta autorizza la loro migrazione. Si
conservano i controlli di comportamento e si verifica la coerenza del nuovo
sistema, senza imporre le vecchie proprietà CSS.

## Layout base condiviso

Ogni nuova pagina usa il layout base: sidebar blu notte con il menu della
Dashboard, intestazione con titolo, sottotitolo, azioni e utente, contenuto
con margini di 32 px. Sotto 1024 px la sidebar si apre dal pulsante menu.

Scala dell'interfaccia (1° novembre 2026): il layout base mostra sempre la
stessa area di lavoro, circa 1707 × 960 px, qualunque siano il
ridimensionamento di Windows e lo zoom del browser. `shell.js` calcola
`--gf-ui-scale` (lato più stretto rispetto a quell'area, tra 0,75 e 1,5; 1
sotto i 1024 px reali) e `layout.css` applica `zoom` al body. Con lo zoom
`100vh` e `100vw` non coprono più la finestra: usare `--gf-viewport-height` e
`--gf-viewport-width` di `theme.css`. Le regole che dipendono dalla larghezza
disponibile usano `@container gf-content` (il contenuto della pagina, già
scalato) invece delle media query sulla finestra; le media query restano solo
per il passaggio a 1024 px e per i portali senza layout base.

```html
<body data-gf-surface="workspace" data-gf-layout="base"
      data-gf-nav-active="clienti" data-gf-title="Clienti"
      data-gf-subtitle="Anagrafica e indirizzi di consegna">
  <button class="gf-button" data-variant="primary" data-gf-slot="header-actions">Nuovo cliente</button>
  <main data-gf-shell-content>…</main>
  <script src="/static/design-system/shell.js" defer></script>
</body>
```

Il menu standard è `GFShell.NAV` in `shell.js`; uno
`<script type="application/json" id="gf-shell-nav">` lo sostituisce solo
dove serve un menu diverso (per esempio il catalogo). shell.js crea i nodi con
`textContent` e non interpreta testi come HTML.

## Catalogo dei componenti (/catalogo)

Il catalogo sostituisce il vecchio UI kit: `docs/design-system/catalogo.html`,
servito da `/catalogo` **solo fuori produzione** (`APP_ENV` diverso da
`production`/`prod`). Il file sta in docs, che Docker non copia, quindi in
produzione la route risponde 404. Mostra le variabili di `theme.css` lette in
automatico, il layout base e tutti i componenti con dati di esempio, senza
chiamare API o modificare dati. Ogni nuovo componente approvato va aggiunto qui.

## Verifica

```text
python -m pytest tests -q -ra
node --test tests/*.cjs
python tests/check_design_system.py
python tests/check_management_design.py after
python tests/check_electric_responsive.py
node tests/check_tracking_responsive.js
node tests/check_gps_responsive.js
```

I browser usano Chromium/Playwright, server locale e API sintetiche.
Richieste esterne sono bloccate; nessun database di produzione, email,
pagamento o servizio a pagamento viene contattato. La suite backend resta
intatta. Le verifiche coprono 390/768/1024/1440 px e mantengono anche il
controllo elettrico a 320 px.

Si controllano stili calcolati dei veri pulsanti e campi contro lo UI kit,
etichette/azioni mobile, navigazione, tastiera/focus, retry clienti,
geometria e disegno locale della firma, filtri, modali, quote, mappe,
paginazione e CSV dei completati. I controlli delle tabelle verificano anche che
le etichette delle azioni restino su una riga; la sidebar mantiene icone
senza cornici residue e contrasto del marchio sulla superficie scura. I test Mezzi aprono il drawer e il riepilogo
quote attuali, invece di selezionare campi nascosti.

Screenshot e report: `test-results/design-system/`,
`test-results/management-design/` e directory esistenti.
La CI conserva gli artefatti anche in caso di fallimento.
I test non certificano da soli ogni dato, browser o dispositivo possibile.

## Manutenzione

I rischi principali sono cascata legacy, markup generato, overlay/drawer,
tabelle larghe, navigazione mobile, mappe e firma. Adottare i componenti comuni
prima di aggiungere regole; conservare ID/eventi e verificare il flusso quando
cambia la geometria. Eliminare progressivamente CSS superato solo dopo avere
verificato gli utilizzi: una cancellazione generale non fa parte del restyling.
