/*
 * Costanti del modulo OAuth (docs/SERVER.md §5 e §9). I tempi sono in millisecondi,
 * salvo i nomi che dicono altro.
 */

export const MS_PER_SECOND = 1000;
export const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

// Access token: 1 ora, solo in memoria (docs/SERVER.md §3.2).
export const ACCESS_TOKEN_TTL_SECONDS = SECONDS_PER_MINUTE * MINUTES_PER_HOUR;
export const ACCESS_TOKEN_TTL_MS = ACCESS_TOKEN_TTL_SECONDS * MS_PER_SECOND;

// Refresh token: 30 giorni, su disco come hash SHA-256.
const REFRESH_TOKEN_TTL_DAYS = 30;
export const REFRESH_TOKEN_TTL_MS =
  REFRESH_TOKEN_TTL_DAYS * HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND;

// Client registrato inattivo: senza refresh token validi e più vecchio di 45 giorni, viene
// eliminato alla prossima registrazione o emissione di token (docs/SERVER.md §5.2).
const IDLE_CLIENT_TTL_DAYS = 45;
export const IDLE_CLIENT_TTL_MS =
  IDLE_CLIENT_TTL_DAYS * HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND;

// Codice di autorizzazione: 60 secondi, monouso.
export const AUTHORIZATION_CODE_TTL_MS = SECONDS_PER_MINUTE * MS_PER_SECOND;

// Consenso: token CSRF di 32 byte, valido 5 minuti, monouso (docs/SERVER.md §3.2 e §5.4).
const CONSENT_TTL_MINUTES = 5;
export const CONSENT_TOKEN_BYTES = 32;
export const CONSENT_TTL_MS = CONSENT_TTL_MINUTES * SECONDS_PER_MINUTE * MS_PER_SECOND;

// Tetto dei client registrati (D8): oltre, escono prima quelli senza refresh token validi.
export const MAX_REGISTERED_CLIENTS = 50;
export const MAX_REDIRECT_URIS = 10;
export const MAX_CLIENT_NAME_LENGTH = 200;

// Lunghezze in byte prima della codifica base64url.
export const TOKEN_BYTES = 32;
export const CLIENT_ID_BYTES = 32;
export const AUTHORIZATION_CODE_BYTES = 32;

export const RESPONSE_TYPE_CODE = 'code';
export const CODE_CHALLENGE_METHOD_S256 = 'S256';
export const ERROR_ACCESS_DENIED = 'access_denied';
// Valori del campo `decision` del form di consenso (docs/SERVER.md §5.4).
export const DECISION_ALLOW = 'allow';
export const DECISION_DENY = 'deny';
export const GRANT_AUTHORIZATION_CODE = 'authorization_code';
export const GRANT_REFRESH_TOKEN = 'refresh_token';
export const TOKEN_AUTH_METHOD_NONE = 'none';
export const TOKEN_TYPE_BEARER = 'Bearer';

export const HTTPS_PROTOCOL = 'https:';
export const HTTP_PROTOCOL = 'http:';
// Host loopback ammessi con http, come `URL.hostname` (RFC 8252 §7.3, D3). `[::1]` è l'IPv6 con le parentesi.
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);
export const LOCALHOST_HOSTNAME = 'localhost';
// Suffissi di nomi riservati: un Client ID Metadata Document non può stare su questi host (D7).
export const RESERVED_HOST_SUFFIXES: readonly string[] = ['.localhost', '.local', '.internal'];

// IPv4 in forma decimale puntata, come la restituisce il parsing WHATWG di URL.
// Accetta `203.0.113.7`. Non accetta `example.it` (nessun gruppo numerico).
// https://regex101.com/?regex=%5E%5Cd%7B1%2C3%7D(%3F%3A%5C.%5Cd%7B1%2C3%7D)%7B3%7D%24&testString=203.0.113.7%0Aexample.it&flavor=javascript
export const IPV4_HOST_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// Scope unico del connettore (D5). I valori richiesti sconosciuti si ignorano.
export const SCOPE_WEBEEP_READ = 'webeep:read';
export const SCOPES_SUPPORTED: readonly string[] = [SCOPE_WEBEEP_READ];
export const RESOURCE_NAME = 'WeBeep';

// Parametro `iss` delle risposte di autorizzazione (RFC 9207, D4).
export const ISS_PARAM = 'iss';
export const STATE_PARAM = 'state';

// Client ID Metadata Document (D7): un client_id che inizia con questo prefisso è un URL.
export const CLIENT_ID_URL_PREFIX = 'https://';
const CLIENT_METADATA_TIMEOUT_SECONDS = 5;
export const CLIENT_METADATA_TIMEOUT_MS = CLIENT_METADATA_TIMEOUT_SECONDS * MS_PER_SECOND;
const BYTES_PER_KIB = 1024;
const CLIENT_METADATA_MAX_KIB = 64;
export const CLIENT_METADATA_MAX_BYTES = CLIENT_METADATA_MAX_KIB * BYTES_PER_KIB;
const CLIENT_METADATA_CACHE_TTL_MINUTES = 10;
export const CLIENT_METADATA_CACHE_TTL_MS =
  CLIENT_METADATA_CACHE_TTL_MINUTES * SECONDS_PER_MINUTE * MS_PER_SECOND;
export const CLIENT_METADATA_CACHE_MAX_ENTRIES = 50;
export const CLIENT_METADATA_FETCHES_PER_MINUTE = 10;
export const CLIENT_METADATA_WINDOW_MS = SECONDS_PER_MINUTE * MS_PER_SECOND;
export const JSON_MEDIA_TYPE = 'application/json';

const PKCE_MIN_LENGTH = 43;
const PKCE_MAX_LENGTH = 128;
// PKCE (RFC 7636 §4.1 e §4.2): code_verifier e code_challenge sono lunghi da 43 a 128
// caratteri, tra lettere, cifre e i simboli - . _ ~.
// Accetta: `dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` (43 caratteri, esempio della RFC).
// Non accetta: `corto` (troppo breve) oppure valori con `+`, `/` o `=`.
// https://regex101.com/?regex=%5E%5BA-Za-z0-9._~-%5D%7B43%2C128%7D%24&testString=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk&flavor=javascript
export const PKCE_VALUE_PATTERN = new RegExp(`^[A-Za-z0-9._~-]{${PKCE_MIN_LENGTH},${PKCE_MAX_LENGTH}}$`);

// Percorsi del modulo.
export const PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
export const PROTECTED_RESOURCE_ALIAS_PATH = '/.well-known/oauth-protected-resource/mcp';
export const AUTHORIZATION_SERVER_PATH = '/.well-known/oauth-authorization-server';
export const REGISTER_PATH = '/register';
export const AUTHORIZE_PATH = '/authorize';
export const CONSENT_PATH = '/authorize/consent';
export const TOKEN_PATH = '/token';
export const REVOKE_PATH = '/revoke';

export const BEARER_SCHEME = 'bearer';
export const BEARER_SEPARATOR = ' ';
