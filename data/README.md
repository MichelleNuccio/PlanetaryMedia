# Dataset satelliti GNSS

`gnss_satellites.csv` contiene tutti i 155 record del gruppo GNSS di CelesTrak disponibili il 6 dicembre 2026. Include GPS, GLONASS, Galileo, BeiDou, QZSS, NavIC/IRNSS e satelliti di augmentation SBAS.

- `gnss_satellites.js` è la copia browser-friendly del CSV e include il campo `OPS_STATUS` della tabella CelesTrak.
- Fonte: [CelesTrak — gruppo GNSS](https://celestrak.org/NORAD/elements/gp.php?GROUP=gnss&FORMAT=csv)
- Stati operativi: snapshot da [CelesTrak — tabella GNSS con stati](https://celestrak.org/NORAD/elements/table.php?GROUP=gnss&SHOW-OPS), consultata il 6 dicembre 2026. I 155 record sono composti da 144 operativi (`+`), 5 parzialmente operativi (`P`), 5 di riserva (`B`) e 1 spare (`S`). La performance mostra `+` e `P` (149 satelliti) ed esclude riserve e spare.
- Formato: CSV con elementi orbitali GP/OMM e stato operativo (`OPS_STATUS`); `EPOCH` indica l'epoca degli elementi di ogni satellite.
- Aggiornamento: CelesTrak pubblica aggiornamenti GP ogni due ore. Scaricare il file solo quando serve e non interrogare la fonte più spesso di una volta ogni due ore; consultare la [policy d'uso](https://celestrak.org/usage-policy.php).

**Nota:** gli stati sono quelli riportati nella tabella CelesTrak, non una conferma in tempo reale della trasmissione o dell'utilizzabilità del segnale da parte di un ricevitore. Gli elementi GP/OMM vengono propagati con SGP4 all'avvio e forniscono posizioni orbitali stimate, non i messaggi di navigazione trasmessi dai satelliti. La distanza radiale è compressa per adattarla alla scena verticale.

Il visualizzatore [gnss_globe_3d.py](../archivio/globo-gnss/gnss_globe_3d.py) usa tutti i 155 record, calcola posizioni per un istante UTC con SGP4 e converte TEME in ECEF tramite GMST; a differenza della performance web, mostra le distanze orbitali senza compressione.

Il CSV corrente contiene l'anno di lancio codificato in `OBJECT_ID` e lo stato operativo al momento dello snapshot; non contiene gli anni di attivazione e disattivazione del servizio, né elementi orbitali storici dei satelliti non più nel gruppo GNSS. Non usare `B` (backup) o `S` (spare) come sinonimi di satellite dismesso: sono categorie di stato attuali distinte.

## Osservazione terrestre e immagini

`earth_observation_satellites.js` è uno snapshot di 166 record GP/OMM del gruppo [CelesTrak Earth Resources](https://celestrak.org/NORAD/elements/gp.php?GROUP=resource&FORMAT=json), acquisito il 6 dicembre 2026. La scena lo usa per posizionare i satelliti d'osservazione terrestre dopo la fase orbitale GNSS.

Il gruppo include missioni ottiche, radar e altri sensori per l'osservazione della Terra, ma non è un elenco certificato di satelliti attivi né garantisce che ogni oggetto produca immagini. Gli elementi GP/OMM forniscono orbite stimate, non le impronte a terra, le acquisizioni o le immagini trasmesse; le impronte animate nella scena sono schematiche e non descrivono l'apertura reale dei sensori.

## Continenti

`natural-earth-land.js` contiene una maschera a mezzo grado derivata dai [poligoni di terra di Natural Earth a scala 1:110 milioni](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/). I campioni sono ordinati da sud a nord, poi da ovest a est, con il primo campione nel bit meno significativo del primo byte.
