/*
 * Client ID Metadata Documents (D7, docs/SERVER.md §5.8): il `client_id` è l'URL di un documento
 * JSON che descrive il client. Il documento si legge, si valida e si tiene in cache per 10
 * minuti; non si salva mai sul disco.
 */
import { z } from 'zod';
import {
  CLIENT_ID_URL_PREFIX,
  CLIENT_METADATA_CACHE_MAX_ENTRIES,
  CLIENT_METADATA_CACHE_TTL_MS,
  CLIENT_METADATA_MAX_BYTES,
  CLIENT_METADATA_TIMEOUT_MS,
  HTTPS_PROTOCOL,
  IPV4_HOST_PATTERN,
  JSON_MEDIA_TYPE,
  LOCALHOST_HOSTNAME,
  MAX_CLIENT_NAME_LENGTH,
  MAX_REDIRECT_URIS,
  RESERVED_HOST_SUFFIXES,
  TOKEN_AUTH_METHOD_NONE,
} from './constants.js';
import type { MetadataCacheRecord, MetadataFetch, ResolvedClient } from './context.js';
import { isAllowedRedirectUri } from './redirect-uri.js';
import { normalizeName } from './params.js';

const HTTP_STATUS_OK = 200;
const IPV6_LITERAL_PREFIX = '[';
const NO_BYTES = 0;

/** Documento letto: i campi che servono; gli altri si ignorano (D7). */
const metadataDocumentSchema = z.object({
  client_id: z.string(),
  client_name: z.string().max(MAX_CLIENT_NAME_LENGTH).optional(),
  redirect_uris: z.array(z.string()).min(1).max(MAX_REDIRECT_URIS),
  token_endpoint_auth_method: z.literal(TOKEN_AUTH_METHOD_NONE).optional(),
});

/** Vero se il client_id ha la forma di un URL di documento (inizia con https://). */
export const isMetadataUrl = (clientId: string): boolean => clientId.startsWith(CLIENT_ID_URL_PREFIX);

/** Host letterale IP: IPv6 (con le parentesi, come le restituisce URL) o IPv4 in forma decimale. */
const isIpLiteral = (host: string): boolean =>
  host.startsWith(IPV6_LITERAL_PREFIX) || IPV4_HOST_PATTERN.test(host);

const isReservedHost = (host: string): boolean =>
  host === LOCALHOST_HOSTNAME || RESERVED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));

/**
 * URL valido come client_id di documento: https, senza frammento né utente o password, con un
 * percorso diverso da `/`, con un hostname che non è un IP letterale né un nome riservato.
 * Un URL non valido è un client sconosciuto: non si fa nessuna richiesta di rete.
 */
export const isValidMetadataUrl = (clientId: string): boolean => {
  if (!isMetadataUrl(clientId) || clientId.includes('#') || !URL.canParse(clientId)) return false;
  const url = new URL(clientId);
  return (
    url.protocol === HTTPS_PROTOCOL &&
    url.username === '' &&
    url.password === '' &&
    url.pathname !== '/' &&
    !isIpLiteral(url.hostname) &&
    !isReservedHost(url.hostname)
  );
};

/** Host del client_id di documento, per la pagina di consenso; undefined per gli altri client. */
export const verifiedHostOf = (clientId: string): string | undefined =>
  isValidMetadataUrl(clientId) ? new URL(clientId).host : undefined;

/**
 * Richiesta del documento. Un errore di rete, di DNS, un redirect (rifiutato) o il timeout
 * diventano `null`: il documento è irraggiungibile, non un errore del server.
 */
const requestDocument = async (fetchImpl: MetadataFetch, url: string): Promise<Response | null> => {
  try {
    return await fetchImpl(url, {
      redirect: 'error',
      headers: { Accept: JSON_MEDIA_TYPE },
      signal: AbortSignal.timeout(CLIENT_METADATA_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
};

const concatChunks = (chunks: readonly Uint8Array[], size: number): Uint8Array => {
  const joined = new Uint8Array(size);
  chunks.reduce((offset, chunk) => {
    joined.set(chunk, offset);
    return offset + chunk.byteLength;
  }, NO_BYTES);
  return joined;
};

/**
 * Legge il corpo fino al limite. Si legge a pezzi e si interrompe appena si supera il limite,
 * così un documento enorme non finisce in memoria. Restituisce null se è troppo grande.
 */
const readChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  chunks: readonly Uint8Array[],
  size: number,
): Promise<Uint8Array | null> => {
  const result = await reader.read();
  if (result.done) return concatChunks(chunks, size);
  const total = size + result.value.byteLength;
  if (total > CLIENT_METADATA_MAX_BYTES) {
    await reader.cancel();
    return null;
  }
  return readChunks(reader, [...chunks, result.value], total);
};

const readBounded = async (response: Response): Promise<Uint8Array | null> => {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) > CLIENT_METADATA_MAX_BYTES) return null;
  if (response.body === null) return new Uint8Array(NO_BYTES);
  return readChunks(response.body.getReader(), [], NO_BYTES);
};

/** Corpo come JSON: null se la lettura fallisce, il testo non è UTF-8 valido o non è JSON. */
const parseJson = async (response: Response): Promise<unknown> => {
  try {
    const bytes = await readBounded(response);
    if (bytes === null) return null;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // Corpo illeggibile o troncato dal timeout: è un documento non valido, non un errore del server.
    return null;
  }
};

/**
 * Recupera e valida il documento di `url`. Restituisce il client risolto, o null se il
 * documento è irraggiungibile, troppo grande, non valido o non descrive questo `url`.
 */
export const fetchClientMetadata = async (fetchImpl: MetadataFetch, url: string): Promise<ResolvedClient | null> => {
  const response = await requestDocument(fetchImpl, url);
  if (response === null || response.status !== HTTP_STATUS_OK) return null;

  const parsed = metadataDocumentSchema.safeParse(await parseJson(response));
  if (!parsed.success) return null;
  const document = parsed.data;
  if (document.client_id !== url) return null;
  if (!document.redirect_uris.every(isAllowedRedirectUri)) return null;

  return { clientId: url, clientName: normalizeName(document.client_name), redirectUris: document.redirect_uris };
};

/** Aggiunge un documento alla cache: scadute fuori, la più vecchia esce se la cache è piena. */
export const rememberClient = (
  cache: Map<string, MetadataCacheRecord>,
  url: string,
  client: ResolvedClient,
  now: number,
): void => {
  cache.forEach((record, key) => {
    if (record.expiresAt <= now) cache.delete(key);
  });
  // La cache esce per ordine di inserimento: una URL riscritta torna in coda.
  cache.delete(url);
  if (cache.size >= CLIENT_METADATA_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(url, { client, expiresAt: now + CLIENT_METADATA_CACHE_TTL_MS });
};
