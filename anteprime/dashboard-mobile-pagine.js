/* Solo per le anteprime: le pagine interne della dashboard su telefono con dati d'esempio.
   Schema comune (dal prototipo): «Torna alla dashboard», titolo e sottotitolo, azione principale,
   numeri di riepilogo, poi elenchi a schede. Nessuna chiamata al server. */
(function(){
  'use strict';
  const B = (text, status) => ({text, status});
  const OK = t => B(t,'success'), WARN = t => B(t,'warning'), INFO = t => B(t,'info'), NEUTRAL = t => B(t,'neutral'), DANGER = t => B(t,'danger');

  window.GF_PAGES = {
    'giri-in-corso': {title:'Giri in corso', text:'Avanzamento delle consegne e posizione degli autisti', back:'dashboard',
      stats:[{label:'Giri attivi', value:'2', unit:'adesso', tone:'2', icon:'truck'},{label:'Fermate fatte', value:'10', unit:'su 14', tone:'3', icon:'history'}],
      sections:[{title:'Giri attivi', rows:[
        {title:'Alessandro Paglietta · Nocera Inferiore', text:'Fiat Ducato 1 · 2 su 4 fatte · prossima: Bar Pompei Scavi', badge:INFO('In corso'), avatar:'AP', tone:'1'},
        {title:'Luigi Ferri · Napoli Est', text:'Iveco Daily 3 · 8 su 10 fatte · arrivo previsto 13:20', badge:WARN('+12 min'), avatar:'LF', tone:'2'}
      ]}]},
    'giri-programmati': {title:'Giri programmati', text:'Giri confermati dei prossimi giorni', back:'dashboard', action:'+ Nuovo giro',
      stats:[{label:'Questa settimana', value:'7', unit:'giri', tone:'1', icon:'calendar'},{label:'Consegne', value:'41', unit:'previste', tone:'5', icon:'orders'}],
      sections:[{title:'Mercoledì 9 dicembre', rows:[
        {title:'Alessandro Paglietta · Pomigliano d’Arco', text:'Fiat Ducato 1 · 3 consegne · 74,75 km · partenza 07:30', badge:WARN('Programmato')}
      ]},{title:'Giovedì 10 dicembre', rows:[
        {title:'Marco Esposito · Salerno', text:'Iveco Daily 3 · 6 consegne · 92,3 km · partenza 08:00', badge:WARN('Programmato')},
        {title:'Luigi Ferri · Agro Nocerino', text:'Fiat Ducato 2 Maxi · 5 consegne · 48,1 km · partenza 07:45', badge:WARN('Programmato')}
      ]}]},
    ordini: {title:'Ordini', text:'Consegne da pianificare e stato degli ordini', action:'+ Nuovo ordine', search:'Cerca cliente o numero ordine',
      stats:[{label:'Da pianificare', value:'3', unit:'nuovi', tone:'5', icon:'orders'},{label:'In consegna', value:'4', unit:'oggi', tone:'2', icon:'truck'}],
      sections:[{title:'Da pianificare', rows:[
        {title:'#1048 · Salumeria Russo', text:'Via Roma 22, Angri · 6 colli · entro giovedì', badge:WARN('Nuovo')},
        {title:'#1047 · Bar del Corso', text:'Corso Vittorio Emanuele 9, Scafati · 2 colli', badge:WARN('Nuovo')},
        {title:'#1045 · Pizzeria Da Ciro', text:'Via Lepanto 51, Pompei · 4 colli · ZTL', badge:WARN('Nuovo')}
      ]},{title:'In consegna oggi', rows:[
        {title:'#1041 · Bar Pompei Scavi', text:'Giro Nocera Inferiore · fermata 3', badge:INFO('In arrivo')},
        {title:'#1039 · Alimentari Oplonti', text:'Giro Nocera Inferiore · consegnato alle 08:55', badge:OK('Consegnato')}
      ]}]},
    bozze: {title:'Giri in bozza', text:'Giri preparati e non ancora confermati',
      stats:[{label:'Bozze', value:'2', unit:'da confermare', tone:'neutral', icon:'document'},{label:'Consegne', value:'9', unit:'dentro le bozze', tone:'5', icon:'orders'}],
      sections:[{title:'Da confermare', rows:[
        {title:'Ven 11/12 · Costiera Amalfitana', text:'4 consegne · mezzo da scegliere · salvata ieri alle 18:02', badge:NEUTRAL('Bozza')},
        {title:'Sab 12/12 · Avellino', text:'5 consegne · Fiat Ducato 1 · salvata oggi alle 08:15', badge:NEUTRAL('Bozza')}
      ]}]},
    report: {title:'Report', text:'Ultimi 30 giorni', segmented:['7 giorni','30 giorni','Anno'],
      stats:[{label:'Consegne riuscite', value:'96%', unit:'412 su 429', tone:'3', icon:'history'},{label:'Km percorsi', value:'1.240', unit:'84 giri', tone:'1', icon:'truck'},
             {label:'Tempo per fermata', value:'11 min', unit:'in media', tone:'2', icon:'calendar'},{label:'Mancate', value:'17', unit:'cliente chiuso 9', tone:'5', icon:'orders'}],
      sections:[{title:'Per autista', rows:[
        {title:'Alessandro Paglietta', text:'32 giri · 168 consegne · 98% riuscite', badge:OK('98%'), avatar:'AP', tone:'1'},
        {title:'Marco Esposito', text:'27 giri · 141 consegne · 95% riuscite', badge:OK('95%'), avatar:'ME', tone:'3'},
        {title:'Luigi Ferri', text:'25 giri · 120 consegne · 93% riuscite', badge:WARN('93%'), avatar:'LF', tone:'2'}
      ]}]},
    storico: {title:'Storico', text:'Giri completati, firme e foto di consegna', search:'Cerca giro, autista o cliente',
      stats:[{label:'Giri del mese', value:'84', unit:'completati', tone:'1', icon:'history'},{label:'Consegne', value:'412', unit:'riuscite', tone:'3', icon:'orders'}],
      sections:[{title:'Ultimi giri', rows:[
        {title:'Lun 7/12 · Alessandro Paglietta · Salerno', text:'6 consegne · 92,3 km · 2 firme · 4 foto', badge:OK('Completato')},
        {title:'Sab 5/12 · Marco Esposito · Napoli Est', text:'8 consegne · 68,1 km · 1 mancata', badge:WARN('1 mancata')},
        {title:'Ven 4/12 · Luigi Ferri · Torre del Greco', text:'giro annullato dall’ufficio', badge:DANGER('Annullato'), status:'danger'}
      ]}]},
    clienti: {title:'Clienti', text:'Indirizzi, orari di consegna e note', action:'+ Nuovo cliente', search:'Cerca cliente o città',
      stats:[{label:'Clienti', value:'148', unit:'attivi', tone:'1', icon:'customers'},{label:'Indirizzi da verificare', value:'2', unit:'su 152', tone:'5', icon:'deposit'}],
      sections:[{title:'Clienti', rows:[
        {title:'Cash & Carry Nocera', text:'Nocera Inferiore (SA) · scarico 08:00–13:00 · sponda', badge:OK('Verificato'), avatar:'CC', tone:'1'},
        {title:'Alimentari Oplonti', text:'Torre Annunziata (NA) · consegna prioritaria', badge:OK('Verificato'), avatar:'AO', tone:'2'},
        {title:'Bar Pompei Scavi', text:'Pompei (NA) · ZTL fino alle 10:00', badge:OK('Verificato'), avatar:'BP', tone:'3'},
        {title:'Pizzeria Da Ciro', text:'Pompei (NA) · indirizzo da controllare', badge:WARN('Da verificare'), avatar:'DC', tone:'5'}
      ]}]},
    agenti: {title:'Agenti', text:'Agenti di vendita e i loro clienti', action:'+ Nuovo agente',
      stats:[{label:'Agenti', value:'3', unit:'attivi', tone:'1', icon:'user'},{label:'Ordini inviati', value:'26', unit:'questo mese', tone:'5', icon:'orders'}],
      sections:[{title:'Agenti', rows:[
        {title:'Gennaro Cuomo', text:'Zona Agro Nocerino · 42 clienti · 12 ordini', badge:OK('Attivo'), avatar:'GC', tone:'4'},
        {title:'Rosa Amato', text:'Zona Napoli e Vesuviano · 37 clienti · 14 ordini', badge:OK('Attivo'), avatar:'RA', tone:'6'},
        {title:'Paolo De Luca', text:'Zona Salerno · invito non ancora accettato', badge:WARN('Invitato'), avatar:'PD', tone:'2'}
      ]}]},
    collaboratori: {title:'Collaboratori', text:'Chi accede al gestionale e cosa può fare', action:'+ Invita',
      stats:[{label:'Collaboratori', value:'4', unit:'con accesso', tone:'1', icon:'user'},{label:'Amministratori', value:'2', unit:'tutti i permessi', tone:'neutral', icon:'settings'}],
      sections:[{title:'Collaboratori', rows:[
        {title:'Anna Iorio', text:'Amministratore · ultimo accesso oggi 08:02', badge:INFO('Admin'), avatar:'AI', tone:'5'},
        {title:'Ufficio logistica', text:'Pianificazione giri e ordini · ieri 17:40', badge:NEUTRAL('Operatore'), avatar:'UL', tone:'1'},
        {title:'Salvatore Iorio', text:'Solo consultazione · 3 giorni fa', badge:NEUTRAL('Lettura'), avatar:'SI', tone:'3'}
      ]}]},
    depositi: {title:'Depositi', text:'Punti di partenza e di rientro dei mezzi', action:'+ Nuovo deposito',
      stats:[{label:'Depositi', value:'2', unit:'attivi', tone:'1', icon:'deposit'},{label:'Predefinito', value:'Nocera Inferiore', unit:'', tone:'neutral', icon:'deposit', text:true}],
      sections:[{title:'Depositi', rows:[
        {title:'Deposito centrale', text:'Via Fosso Imperatore 12, Nocera Inferiore · apertura 06:30', badge:INFO('Predefinito')},
        {title:'Hub Pomigliano', text:'Via Nazionale delle Puglie 210, Pomigliano d’Arco', badge:OK('Attivo')}
      ]}]},
    mezzi: {title:'Mezzi', text:'Furgoni, targhe e portata', action:'+ Nuovo mezzo', search:'Cerca targa o modello',
      stats:[{label:'In giro', value:'1', unit:'su 12', tone:'2', icon:'truck'},{label:'Disponibili', value:'11', unit:'al deposito', tone:'3', icon:'deposit'}],
      sections:[{title:'Mezzi', rows:[
        {title:'Fiat Ducato 1 · GH 412 KL', text:'1.400 kg · 12 m³ · Alessandro Paglietta', badge:INFO('In giro')},
        {title:'Iveco Daily 3 · GJ 889 MN', text:'Refrigerato · 1.200 kg · pronto al deposito', badge:OK('Disponibile')},
        {title:'Fiat Ducato 2 Maxi · GF 104 RT', text:'1.500 kg · 15 m³ · revisione tra 12 giorni', badge:WARN('Revisione')}
      ]}]},
    autisti: {title:'Autisti', text:'Patenti, turni e disponibilità', action:'+ Nuovo autista', search:'Cerca autista',
      stats:[{label:'In servizio', value:'1', unit:'su 10', tone:'5', icon:'driver'},{label:'App installata', value:'10', unit:'autisti', tone:'3', icon:'user'}],
      sections:[{title:'Autisti', rows:[
        {title:'Alessandro Paglietta', text:'Patente C · Fiat Ducato 1 · giro Nocera Inferiore (2 su 4)', badge:INFO('In servizio'), avatar:'AP', tone:'1'},
        {title:'Marco Esposito', text:'Patente B · turno pomeridiano', badge:OK('Disponibile'), avatar:'ME', tone:'3'},
        {title:'Luigi Ferri', text:'Patente C · ferie fino al 10/12', badge:NEUTRAL('In ferie'), avatar:'LF', tone:'2'}
      ]}]},
    company: {title:'Azienda', text:'Dati aziendali, sede e fatturazione', action:'Modifica',
      stats:[{label:'Piano', value:'Standard', unit:'piano attuale', tone:'1', icon:'company', text:true},{label:'Rinnovo', value:'2 gen', unit:'automatico', tone:'neutral', icon:'calendar', text:true}],
      sections:[{title:'Dati aziendali', kind:'details', rows:[
        ['Ragione sociale','SUPERMERCATI IORIO S.r.l.'],['Partita IVA','05123480655'],['Sede operativa','Via Fosso Imperatore 12, Nocera Inferiore (SA)'],['Email','amministrazione@supermercatiiorio.it'],['Telefono','081 512 3344']
      ]},{title:'Abbonamento', kind:'details', rows:[
        ['Piano','Standard · fino a 3 mezzi'],['Metodo di pagamento','Carta che termina con 4242'],['Prossima fattura','2 gennaio 2027']
      ]}]},
    'chat-autisti': {title:'Chat autisti', text:'Messaggi con gli autisti in giro',
      stats:[{label:'Non letti', value:'1', unit:'messaggio', tone:'5', icon:'chat'},{label:'Autisti in giro', value:'1', unit:'raggiungibili', tone:'2', icon:'driver'}],
      sections:[{title:'Conversazioni', rows:[
        {title:'Alessandro Paglietta', text:'«Consegna Oplonti fatta, vado verso Pompei.» · 2 min fa', badge:INFO('1 nuovo'), avatar:'AP', tone:'1'},
        {title:'Marco Esposito', text:'«Domani carico alle 07:30.» · ieri', avatar:'ME', tone:'3'},
        {title:'Luigi Ferri', text:'«Ricevuto, grazie.» · 5 dic', avatar:'LF', tone:'2'}
      ]},{title:'Alessandro Paglietta', kind:'chat', messages:[
        ['Sono a Torre Annunziata, consegna Oplonti fatta.','Alessandro · 08:55'],
        ['Perfetto. Bar Pompei Scavi apre la ZTL alle 10, entra prima.','Tu · 08:57','me'],
        ['Consegna Oplonti fatta, vado verso Pompei.','Alessandro · 09:10']
      ]}]},
    supporto: {title:'Supporto', text:'Scrivi all’assistenza GiroFacile',
      sections:[{title:'Come possiamo aiutarti?', rows:[
        {title:'Scrivi all’assistenza', text:'Rispondiamo in giornata, dal lunedì al sabato', badge:INFO('Chat')},
        {title:'Guide rapide', text:'Primo giro, import clienti, app autisti', badge:NEUTRAL('Guide')},
        {title:'Le tue richieste', text:'1 richiesta chiusa il 2 dicembre', badge:OK('Chiusa')}
      ]}]},
    settings: {title:'Impostazioni', text:'Consegne, notifiche e account',
      sections:[{title:'Consegne', kind:'settings', rows:[
        ['Firma alla consegna','L’autista non chiude la consegna senza la firma del cliente.',true],
        ['Foto della consegna','Chiedi una foto come prova di consegna.',false],
        ['Avvisa il cliente','Messaggio al cliente quando l’autista è in arrivo.',true]
      ]},{title:'Notifiche', kind:'settings', rows:[
        ['Consegna mancata','Avviso subito in dashboard e per email.',true],
        ['Riepilogo serale','Email con i giri del giorno alle 19:00.',false]
      ]},{title:'Account', rows:[
        {title:'Cambia password', text:'Ultima modifica 3 mesi fa'},
        {title:'Esci', text:'Chiudi la sessione su questo telefono'}
      ]}]}
  };
})();
