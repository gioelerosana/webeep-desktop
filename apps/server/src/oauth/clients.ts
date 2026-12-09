/*
 * Risoluzione del client di una richiesta: prima i registrati (su disco), poi i Client ID
 * Metadata Document (D7, in memoria). I client CIMD non entrano mai in `state.clients`.
 */
import type { WebeepState } from '../state/schema.js';
import { fetchClientMetadata, isMetadataUrl, isValidMetadataUrl, rememberClient } from './client-metadata.js';
import type { OAuthContext, ResolvedClient } from './context.js';

export type ClientLookup =
  | { readonly kind: 'found'; readonly client: ResolvedClient }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'rate-limited' };

const UNKNOWN: ClientLookup = { kind: 'unknown' };
const RATE_LIMITED: ClientLookup = { kind: 'rate-limited' };

/**
 * Un client_id è noto se è un URL di documento (la sua validità si prova con il codice o il
 * refresh token che coincide con lui) oppure se è tra i registrati.
 */
export const clientKnown = (clients: WebeepState['clients'], clientId: string): boolean =>
  isMetadataUrl(clientId) || clients.some((client) => client.clientId === clientId);

/**
 * Risolve il client di `/authorize`. Un documento già in cache non conta nel limite; ogni
 * recupero dal web sì (10 al minuto per IP, D7).
 */
export const resolveClient = async (ctx: OAuthContext, clientId: string, clientIp: string): Promise<ClientLookup> => {
  if (!isMetadataUrl(clientId)) {
    const state = await ctx.store.read();
    const client = state.clients.find((candidate) => candidate.clientId === clientId);
    if (client === undefined) return UNKNOWN;
    return {
      kind: 'found',
      client: { clientId, clientName: client.clientName, redirectUris: client.redirectUris },
    };
  }

  if (!isValidMetadataUrl(clientId)) return UNKNOWN;
  const now = Date.now();
  const cached = ctx.metadataCache.get(clientId);
  if (cached !== undefined && cached.expiresAt > now) return { kind: 'found', client: cached.client };

  if (ctx.metadataFetchLimiter.isLimited(clientIp)) return RATE_LIMITED;
  // Ogni recupero dal web conta nel limite, anche se riesce: il limitatore condiviso espone
  // solo `recordFailure` come contatore, quindi lo usiamo per contare i tentativi di recupero.
  // Il nome è quello dell'API condivisa, non significa che il recupero sia fallito.
  ctx.metadataFetchLimiter.recordFailure(clientIp);
  const client = await fetchClientMetadata(ctx.fetchMetadata, clientId);
  if (client === null) return UNKNOWN;
  rememberClient(ctx.metadataCache, clientId, client, now);
  return { kind: 'found', client };
};

