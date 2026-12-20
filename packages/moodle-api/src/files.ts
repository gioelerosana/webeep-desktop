/*
 * File di WeBeep: controllo dell'origine, riscrittura del percorso, nomi sicuri e richiesta HTTP.
 *
 * Niente Electron e niente disco: il token arriva come parametro e non esce mai in un messaggio
 * d'errore. Le parti che toccano il disco (cache, file `.part`, apertura) restano nell'app.
 */
import { authenticatedFileUrl } from './endpoints.js';
import { MoodleNetworkError } from './errors.js';
import { WEBEEP_SITE_URL } from './site.js';

const WEBEEP_ORIGIN = new URL(WEBEEP_SITE_URL).origin;
const HTTPS_PROTOCOL = 'https:';
// Segmento del percorso dei file protetti di Moodle: solo questi richiedono il token.
const PLUGINFILE_MARKER = 'pluginfile.php';
// Le copertine dei corsi e gli avatar arrivano come `/pluginfile.php/…`, che vuole la sessione del browser:
// con il token del web service il percorso giusto è `/webservice/pluginfile.php/…` (come i file dei moduli).
const PLUGINFILE_PATH_PREFIX = '/pluginfile.php/';
const WEBSERVICE_PLUGINFILE_PATH_PREFIX = '/webservice/pluginfile.php/';
const CONTENT_LENGTH_HEADER = 'content-length';
const LOCATION_HEADER = 'location';
// Redirect HTTP che indicano una nuova destinazione in `Location`.
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
// Redirect seguiti a mano: più di così è un loop o un comportamento anomalo, si interrompe.
const MAX_REDIRECTS = 5;
const MAX_SEGMENT_LENGTH = 120;
// Profondità massima di sottocartelle accettata: previene percorsi eccessivamente annidati su disco.
const MAX_PATH_DEPTH = 10;
const FALLBACK_SEGMENT = 'senza-nome';
const RESERVED_NAME_PREFIX = '_';
const ROOT_FILE_PATH = '/';
// Segmento fisso negli URL Moodle dei file dentro una cartella (`mod_folder`).
const MOD_FOLDER_CONTENT_MARKER = '/mod_folder/content/';
// Dopo `/mod_folder/content/<rev>/` servono almeno una sottocartella e il nome del file.
const MIN_AFTER_REVISION_SEGMENTS = 2;
const NOT_FOUND_INDEX = -1;

/** L'URL non è https://webeep.polimi.it: non si scarica nulla da altri host. Il messaggio non riporta l'URL. */
export class InvalidWebeepUrlError extends Error {
  override readonly name = 'InvalidWebeepUrlError';

  constructor() {
    super('Il file non proviene da WeBeep');
  }
}

/** Il file dichiara (Content-Length) più byte di quelli accettati dal chiamante. */
export class WebeepFileTooLargeError extends Error {
  override readonly name = 'WebeepFileTooLargeError';

  constructor(readonly maxBytes: number) {
    super(`Il file supera il limite di ${maxBytes} byte`);
  }
}

/**
 * Un redirect porta fuori da webeep.polimi.it, o la sua `Location` non è un URL valido: il download
 * si ferma senza contattare l'altro host. Il messaggio non riporta l'URL di destinazione.
 */
export class UnsafeRedirectError extends Error {
  override readonly name = 'UnsafeRedirectError';

  constructor() {
    super('Il file è stato reindirizzato fuori da WeBeep');
  }
}

/** Il testo non è un URL valido: per l'app non è un file di WeBeep, senza altri dettagli. */
const parseUrl = (text: string): URL | undefined => {
  try {
    return new URL(text);
  } catch {
    // Testo che il parser non accetta: si tratta come "non è di WeBeep", è un esito atteso e non un guasto.
    return undefined;
  }
};

/** L'URL come `URL` se è https su WeBeep, altrimenti `undefined`. */
const webeepUrlOf = (text: string): URL | undefined => {
  const url = parseUrl(text);
  return url?.protocol === HTTPS_PROTOCOL && url.origin === WEBEEP_ORIGIN ? url : undefined;
};

/** Vero se la stringa è un URL https di WeBeep: l'unico tipo di URL che l'app scarica. */
export const isWebeepUrl = (text: string): boolean => webeepUrlOf(text) !== undefined;

/** Il percorso è un file protetto di Moodle (`pluginfile.php`, anche in `/webservice/pluginfile.php/`). */
const isPluginfileUrl = (url: URL): boolean => url.pathname.includes(PLUGINFILE_MARKER);

/**
 * Copia dell'URL con `/pluginfile.php/…` riscritto in `/webservice/pluginfile.php/…`, il percorso
 * che accetta il token del web service. Gli altri percorsi restano invariati.
 */
export const toWebserviceUrl = (url: URL): URL => {
  const rewritten = new URL(url);
  if (url.pathname.startsWith(PLUGINFILE_PATH_PREFIX)) {
    rewritten.pathname = `${WEBSERVICE_PLUGINFILE_PATH_PREFIX}${url.pathname.slice(PLUGINFILE_PATH_PREFIX.length)}`;
  }
  return rewritten;
};

// Caratteri non ammessi nei nomi di file su Windows/Linux/macOS e caratteri di controllo:
// "Analisi 1: esercizi/parte?" → "Analisi 1_ esercizi_parte_"; "Fisica" resta invariato.
// https://regex101.com/?regex=%5B%3C%3E%3A%22%2F%5C%5C%7C%3F*%5Cx00-%5Cx1f%5D&testString=Analisi%201%3A%20esercizi%2Fparte%3F%0AFisica&flavor=javascript&flags=g
const UNSAFE_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;
// Punti e spazi finali, vietati su Windows: "slide. " → "slide"; "slide.pdf" resta invariato.
// https://regex101.com/?regex=%5B.%20%5D%2B%24&testString=slide.%20%0Aslide.pdf&flavor=javascript
const TRAILING_DOTS_AND_SPACES = /[. ]+$/;
// Separatori di percorso POSIX (`/`) e Windows (`\`): accetta `/` e `\`.
// Passa: "Settimana 1/Esercizi\\PDF"; non passa: "Settimana 1".
// https://regex101.com/?regex=%5B%2F%5C%5C%5D&testString=Settimana%201%2FEsercizi%5CPDF%0ASettimana%201&flavor=javascript
const PATH_SEPARATORS = /[/\\]/;
// Nomi di dispositivo riservati su Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9), anche con estensione:
// Passa: "CON" e "nul.txt"; non passa: "CONSOLE" e "COM10".
// https://regex101.com/?regex=%5E(con%7Cprn%7Caux%7Cnul%7Ccom%5B1-9%5D%7Clpt%5B1-9%5D)(%5C..%2B)%3F%24&testString=CON%0Anul.txt%0ACONSOLE%0ACOM10&flavor=javascript&flags=i
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..+)?$/i;

/** Un segmento di percorso sicuro: niente separatori, niente `..`, niente nomi riservati Windows, lunghezza limitata. */
export const sanitizeSegment = (raw: string): string => {
  const cleaned = raw.replace(UNSAFE_FILENAME_CHARS, '_').replace(TRAILING_DOTS_AND_SPACES, '').trim();
  const safe = cleaned === '..' || cleaned === '.' ? '' : cleaned;
  const guarded = WINDOWS_RESERVED_NAME.test(safe) ? `${RESERVED_NAME_PREFIX}${safe}` : safe;
  return guarded.slice(0, MAX_SEGMENT_LENGTH) || FALLBACK_SEGMENT;
};

/**
 * Estrae i segmenti di un percorso relativo Moodle: divide su `/` e `\`, ripulisce gli spazi
 * agli estremi e scarta segmenti vuoti, `.` e `..`.
 */
export const parseRelativePathSegments = (rawPath: string | undefined): readonly string[] => {
  if (rawPath === undefined) return [];
  return rawPath
    .split(PATH_SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
};

/** Campi minimi di un contenuto di modulo necessari a risolverne il percorso relativo. */
export type ModuleFilePathInput = {
  readonly filepath?: string;
  readonly fileurl?: string;
  readonly filename: string;
};

/** Rimuove query (`?…`) e frammento (`#…`) da un URL grezzo senza lanciare eccezioni. */
const stripQueryAndHash = (rawUrl: string): string => {
  const [beforeHash = ''] = rawUrl.split('#');
  const [cleanUrl = ''] = beforeHash.split('?');
  return cleanUrl;
};

/** Decodifica un segmento URL senza lanciare eccezioni su percent-encoding malformato. */
const safeDecodeUriSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    // Percent-encoding malformato nell'URL: manteniamo il segmento grezzo senza bloccare il percorso.
    return segment;
  }
};

/** Formatta una lista di segmenti nel percorso canonico Moodle (`/a/b/` oppure `/`). */
const formatMoodlePath = (segments: readonly string[]): string =>
  segments.length > 0 ? `${ROOT_FILE_PATH}${segments.join(ROOT_FILE_PATH)}${ROOT_FILE_PATH}` : ROOT_FILE_PATH;

/**
 * Fallback difensivo per `mod_folder`: estrae i segmenti di sottocartella da un URL
 * `/mod_folder/content/<rev>/<seg1>/.../<filename>`, decodificandoli in modo sicuro.
 */
const extractModFolderSegmentsFromUrl = (fileUrl: string | undefined): readonly string[] => {
  if (!fileUrl) return [];
  const cleanUrl = stripQueryAndHash(fileUrl);
  const markerIndex = cleanUrl.indexOf(MOD_FOLDER_CONTENT_MARKER);
  if (markerIndex === NOT_FOUND_INDEX) return [];

  const afterMarker = cleanUrl.slice(markerIndex + MOD_FOLDER_CONTENT_MARKER.length);
  const [revision, ...rest] = afterMarker.split(ROOT_FILE_PATH);
  const fileSegment = rest[rest.length - 1];
  if (!revision || rest.length < MIN_AFTER_REVISION_SEGMENTS || !fileSegment) return [];

  return rest.slice(0, rest.length - 1).flatMap((segment) => parseRelativePathSegments(safeDecodeUriSegment(segment)));
};

/**
 * Risolve il percorso relativo Moodle (`/a/b/` oppure `/`) di un file di modulo.
 * Usa `filepath` quando contiene almeno una sottocartella; altrimenti prova il fallback
 * difensivo estraendo i segmenti dall'URL `mod_folder`.
 */
export const resolveModuleFilePath = (content: ModuleFilePathInput): string => {
  const fromField = parseRelativePathSegments(content.filepath);
  if (fromField.length > 0) return formatMoodlePath(fromField);

  const fromUrl = extractModFolderSegmentsFromUrl(content.fileurl);
  return formatMoodlePath(fromUrl);
};

/**
 * Converte un percorso relativo Moodle in segmenti sicuri per il filesystem: scarta `.` e `..`,
 * limita la profondità a `MAX_PATH_DEPTH` e sanitizza ogni segmento (inclusi i nomi riservati Windows).
 */
export const sanitizePathSegments = (rawPath: string | undefined): readonly string[] =>
  parseRelativePathSegments(rawPath).slice(0, MAX_PATH_DEPTH).map(sanitizeSegment);

export type FetchWebeepFileOptions = {
  /** URL del file su WeBeep (`https://webeep.polimi.it/…`): altri host sono rifiutati. */
  readonly fileUrl: string;
  /**
   * Token del web service. Va in query solo sui file protetti (`pluginfile.php`).
   * È una credenziale: non finisce in messaggi d'errore né in log.
   */
  readonly token: string;
  readonly signal?: AbortSignal;
  /** Dimensione massima accettata, confrontata con il Content-Length. Senza, nessun limite. */
  readonly maxBytes?: number;
};

/** URL con cui si richiede il file. Il token si aggiunge solo ai file protetti. */
const requestUrlOf = (url: URL, token: string): string =>
  isPluginfileUrl(url) ? authenticatedFileUrl(toWebserviceUrl(url).toString(), token) : url.toString();

/** Dimensione dichiarata dal server; senza l'intestazione vale 0 (nessun limite applicabile). */
const declaredLength = (response: Response): number => Number(response.headers.get(CONTENT_LENGTH_HEADER));

/**
 * Una richiesta con redirect manuali: la destinazione si controlla prima di essere seguita, così il
 * token non parte mai verso un altro host.
 */
const requestOnce = async (url: URL, token: string, signal: AbortSignal | undefined): Promise<Response> => {
  try {
    return await fetch(requestUrlOf(url, token), { redirect: 'manual', signal });
  } catch (cause) {
    // Un'interruzione voluta dal chiamante resta com'è; il resto è rete giù, senza URL nel messaggio.
    if (signal?.aborted) throw cause;
    throw new MoodleNetworkError('Impossibile contattare WeBeep', undefined, { cause });
  }
};

/** La `Location` risolta rispetto all'URL corrente, o `undefined` se non è un URL valido. */
const resolveLocation = (location: string, base: URL): URL | undefined =>
  URL.canParse(location, base) ? new URL(location, base) : undefined;

/**
 * Segue i redirect a mano, al massimo `MAX_REDIRECTS`. Ogni destinazione deve essere un URL di WeBeep;
 * il token si aggiunge solo se la destinazione è un file protetto. Un redirect fuori sito lancia
 * `UnsafeRedirectError` senza richiedere nulla all'altro host.
 */
const followRedirects = async (
  url: URL,
  token: string,
  signal: AbortSignal | undefined,
  redirectsLeft: number,
): Promise<Response> => {
  const response = await requestOnce(url, token, signal);
  const location = response.headers.get(LOCATION_HEADER);
  if (!REDIRECT_STATUSES.has(response.status) || location === null) return response;

  await response.body?.cancel();
  if (redirectsLeft === 0) throw new MoodleNetworkError('Troppi redirect', response.status);
  const next = resolveLocation(location, url);
  if (next === undefined || !isWebeepUrl(next.toString())) throw new UnsafeRedirectError();
  return followRedirects(next, token, signal, redirectsLeft - 1);
};

/**
 * Richiede un file di WeBeep e restituisce la risposta, con il corpo ancora da leggere.
 * Segue al massimo `MAX_REDIRECTS` redirect, solo verso WeBeep.
 * Errori tipizzati: `InvalidWebeepUrlError` (origine non valida), `UnsafeRedirectError` (redirect fuori
 * sito), `MoodleNetworkError` (rete, troppi redirect o stato non ok), `WebeepFileTooLargeError`
 * (Content-Length oltre `maxBytes`).
 */
export const fetchWebeepFile = async (options: FetchWebeepFileOptions): Promise<Response> => {
  const url = webeepUrlOf(options.fileUrl);
  if (!url) throw new InvalidWebeepUrlError();

  const response = await followRedirects(url, options.token, options.signal, MAX_REDIRECTS);

  if (!response.ok || !response.body) {
    throw new MoodleNetworkError(`Download non riuscito (HTTP ${response.status})`, response.status);
  }

  const limit = options.maxBytes;
  if (limit !== undefined && declaredLength(response) > limit) {
    await response.body.cancel();
    throw new WebeepFileTooLargeError(limit);
  }
  return response;
};
