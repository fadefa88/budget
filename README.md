# Banco BPM — prova isolata, NON unire a main

Questo branch contiene esclusivamente una pagina di test e una Pages Function. Non contiene il dashboard o le API di Google Sheets. Non configurare alcun secret in Production e non fare merge.

## Cloudflare Pages

- Branch preview: `bpm-preview`
- Build: `npm run build`, output `dist`
- In Workers & Pages > progetto Budget > Settings > Variables and Secrets, selezionare **Preview** e aggiungere:
  - `BPM_TEST_APP_ID`: UUID dell'app (nome del file PEM senza estensione)
  - `BPM_TEST_PRIVATE_KEY`: secret, testo integrale del file PEM, incluse intestazioni
  - `BPM_TEST_PASSWORD`: secret, password casuale di almeno 24 caratteri, diversa da ogni altra password
- Ridistribuire il branch Preview dopo il salvataggio, se richiesto. Lasciare Production e main invariati.
- Controllare che Access sia attivo anche sull'alias di preview; l'API richiede comunque la password del test.
- La pagina usa il redirect già registrato in Enable Banking: `https://localhost/auth_redirect`. Non modificare la configurazione sul portale Enable Banking. In Safari copiare l'indirizzo finale completo dopo il consenso e incollarlo nella pagina. Non condividerlo.

La Function legge solo ASPSPs, autorizzazioni AIS, sessioni e movimenti (paginati). Nessuna API pagamento, nessuna scrittura su Sheets, nessun job programmato, nessun database, nessun log applicativo dei dati o delle credenziali. Il browser riceve i movimenti e può generare il CSV localmente. Il consenso di prova dura fino a un giorno, compatibilmente con le regole della banca; l'URL di callback deve essere usato entro un'ora. Alla fine rimuovere i tre secret di preview. La password e il callback non vengono salvati in localStorage. Non aprire URL di preview non verificati.

Documentazione API: https://enablebanking.com/docs/api/quick-start/ e https://enablebanking.com/docs/api/reference/

Test locali: `npm test`.
