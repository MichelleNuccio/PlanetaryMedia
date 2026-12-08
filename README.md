# PlanetaryMedia

## Looking up. Searching for a signal

Una prima piattaforma per una performance digitale sul segnale satellitare, dal satellite al ricevitore mobile e alla posizione stimata. La sequenza comincia nel nero con un punto blu al centro: da lì parte il viaggio.

### Esportazioni finali

Questi due MP4 sono esportazioni locali.

- [Master MP4 verticale 2000 × 4000](<esportazioni/Looking Up - Searching for a Signal - Scene Sync - 2000x4000.mp4>)
- [Instagram Reels MP4 1080 × 1920](<esportazioni/Looking Up - Instagram Reels - 1080x1920.mp4>)

L’[anteprima](index.html) usa i dati in `data/` e le librerie in `vendor/`.

### Struttura del codice

- `index.html` carica i dati locali e definisce l’anteprima. `style.css` gestisce l’inquadratura e la timeline.
- `script.js` coordina la riproduzione, le orbite e la registrazione.
- `field.js` gestisce il volume atmosferico, le onde GPS e il mix audio.
- `sequence.js` gestisce il flusso binario Landsat, il globo a frammenti e lo zoom finale.

### Avvio e registrazione

Apri `index.html` per vedere la performance in un riquadro verticale 1:2 con la stessa inquadratura dell’esportazione. La sequenza dura **02:30**. Usa lo slider in basso per scorrere e fermarti su una scena. Usa il pulsante accanto allo slider, fai clic sull’illustrazione o premi **Spazio** per mettere in pausa e riprendere dal punto scelto. La prima pressione su Play avvia l’anteprima con audio. L’altoparlante permette di attivarlo o silenziarlo anche prima di avviare la riproduzione. Premi **R** per registrare un WebM da **2000 × 4000 px** con il mix audio. L’altoparlante controlla l’ascolto dell’anteprima. La richiesta di posizione e il clic su «Allow» sono simulati nell’animazione. Il punto rappresenta il Movement Lab (LL020) usando le coordinate del Milstein Center di Barnard, 40.80969° N, 73.96365° O. [Barnard Movement Lab](https://movement.barnard.edu/using-our-space) · [Coordinate dell’edificio](https://mapcarta.com/W274985956) Per l’hosting statico, conserva i file HTML, CSS e JavaScript insieme alle cartelle `data/` e `vendor/`.

### Montaggio

La sequenza usa campi di particelle e tracce granulari su fondo nero. Nella vista orbitale la Terra è una sfera astratta di particelle che ruota sul proprio asse. Il segnale, le orbite e il passaggio delle tessere si leggono dal movimento. Il montaggio Landsat ricompone l’immagine in frammenti orizzontali.

| Tempo | Scena |
| --- | --- |
| 00:00–00:16 | Punto blu per cinque secondi, richiesta di posizione e clic su «Allow». Il punto blu si espande nelle particelle della sfera. La sfera ruota e cresce fino a occupare il 43% della larghezza. Al termine dello zoom compaiono i satelliti GPS. |
| 00:16–00:31 | La camera entra nello stesso volume di particelle. I quattro segnali deformano il campo e convergono presso il ricevitore, indicato dal punto blu. |
| 00:31–01:20 | La camera riemerge dal volume tra 0:31 e 0:37. Da 0:35 entrano i satelliti di osservazione terrestre. Da circa 0:42 le particelle si raccolgono sulla superficie e fanno emergere i continenti. Verso 0:48 comincia un nuovo zoom sul globo formato. |
| 01:20–01:45 | La Terra completa il primo giro a 01:24 e continua a ruotare come un globo di frammenti satellitari. Dopo il secondo giro il globo si contrae nel punto blu. |
| 01:45–02:30 | Da un campo uniforme di particelle emergono otto viste da [Esri World Imagery](https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer). Lo zoom si stringe attorno al punto blu fisso sul Movement Lab. |

Il parametro di costellazione cambia i satelliti nella prima vista del globo. La sezione del ricevitore usa il GPS. I parametri condivisibili sono `constellation`, `ionosphere`, `troposphere`, `noise` e `duration`.

### Dati e trasformazioni

La ricerca di Tiziana Alocci sulla traduzione dei fenomeni intangibili orienta il metodo. I dati costituiscono la materia che il codice trasforma in densità, traiettorie e suono. [Tiziana Alocci](https://www.tizianaalocci.com/) · [London College of Communication](https://www.arts.ac.uk/colleges/london-college-of-communication/people/tiziana-alocci)

- **Orbite**. [satellite.js](https://github.com/shashwatak/satellite-js) propaga i dati CelesTrak inclusi nel progetto con SGP4. Le posizioni in coordinate terrestri sono riproiettate attorno al sito del ricevitore. Ogni croce porta il PRN GPS o l’identificatore NORAD, e il filamento conserva fino a 126 minuti simulati, campionati ogni sei minuti, con peso visivo maggiore vicino alla posizione corrente. L’epoca è fissata al dataset. Fino allo zoom sul globo formato, verso 0:48, ogni secondo di montaggio vale 120 minuti simulati. Durante lo zoom la scala scende gradualmente a 90 minuti simulati per secondo per tutte le orbite. [Dati e criteri di stato](data/README.md)
- **Atmosfera**. Un solo insieme deterministico di particelle campiona il guscio e il volume. Il campionamento è più fitto vicino alla superficie e sopra il ricevitore. La visibilità dei campioni locali cresce con la prossimità della camera. Le quote, le distanze visive e la densità sono scelte compositive, indipendenti da qualsiasi misura atmosferica in tempo reale.
- **Onde GPS**. La sequenza dei passaggi è ricavata dagli elementi orbitali con la stessa scala temporale delle scie. Quando un satellite sopra l’orizzonte entra nella porzione visibile, la sua direzione fissa l’origine del fronte. L’arrivo a una particella dipende dalla corda angolare su una sfera unitaria e dalla quota. In unità di composizione, il tempo di transito è `corda / 0.53 + (0.34 − quota) × 2.3` secondi di montaggio. Lo spostamento tangenziale domina negli strati rarefatti e intermedi, mentre vicino al ricevitore prevale la compressione radiale seguita dal rilascio. La velocità è una scelta visiva. [Specifica GPS L1](https://www.gps.gov/sites/default/files/2025-07/IS-GPS-800J.pdf)
- **Sonificazione GPS**. Ogni impulso alimenta una voce triangolare a `1575420000/2^23 − 27 + D/86` Hz, dove `D` è il Doppler geometrico in Hz alla partenza. Il livello segue lo stesso inviluppo del fronte, valutato al ricevitore, e varia con elevazione e distanza. Elevazione e azimut controllano il filtro e il pan stereo. I bip seguono gli istanti di comparsa programmati e vengono emessi solo quando la riproduzione li attraversa. Il mute controlla solo l’audio.
- **Landsat**. Dal JPEG in falsi colori si ricavano campioni di luminanza a 8 bit su una griglia 96 × 96. Nel flusso visivo, un bit a 1 è pieno e un bit a 0 è vuoto. Nell’audio, la media di 96 campioni consecutivi `L` controlla l’altezza con `85 + 2.2L` Hz e il filtro con `190 + 3.4L` Hz. La frazione di bit attivi controlla il livello e il baricentro di luminanza controlla il pan. La rete ricompone gli stessi campioni per blocchi. I byte provengono dall’immagine distribuita, non dalla telemetria grezza del sensore. La mappa finale del quartiere è schematica.

- [GPS e segmento di controllo](https://www.gps.gov/gps) e [modello delle pseudodistanze ESA](https://gssc.esa.int/navipedia/index.php/GNSS_Basic_Observables).
- [Landsat 8 USGS](https://www.usgs.gov/landsat-missions/landsat-8) e [collegamento con le stazioni di terra](https://www.usgs.gov/landsat-missions/landsat-data-space-earth).
- L’immagine Landsat 8 di New York in falsi colori è di Michala Garrison, NASA Earth Observatory, su dati USGS. [Chilled New York City](https://science.nasa.gov/earth/earth-observatory/chilled-new-york-city/).
- [Movement Lab del Milstein Center](https://movement.barnard.edu/using-our-space).
