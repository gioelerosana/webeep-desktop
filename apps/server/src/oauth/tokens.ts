/*
 * Token e codici: emissione, verifica, rotazione e revoca (docs/SERVER.md §3 e §5.5-5.6).
 * Gli access token e i codici stanno in memoria, come hash SHA-256; i refresh token
 * stanno nello stato cifrato, sempre come hash.
 */
import { randomBase64Url, sha256Hex } from '../crypto.js';
import type { OAuthClient, RefreshTokenRecord, WebeepState } from '../state/schema.js';
import {
  ACCESS_TOKEN_TTL_MS,
  BEARER_SCHEME,
  BEARER_SEPARATOR,
  IDLE_CLIENT_TTL_MS,
  REFRESH_TOKEN_TTL_MS,
  TOKEN_BYTES,
} from './constants.js';
import type { OAuthContext } from './context.js';
import { clientKnown } from './clients.js';

/** Toglie dalla mappa le voci scadute: così non cresce senza fine. */
export const pruneExpired = <T extends { readonly expiresAt: number }>(records: Map<string, T>, now: number): void => {
  records.forEach((record, key) => {
    if (record.expiresAt <= now) records.delete(key);
  });
};

const activeRefreshTokens = (records: readonly RefreshTokenRecord[], now: number): RefreshTokenRecord[] =>
  records.filter((record) => record.expiresAt > now);

/**
 * Pulizia pigra dello stato (docs/SERVER.md §5.2): toglie i refresh token scaduti e i client
 * registrati inattivi. Un client è inattivo se non ha refresh token validi e il suo `createdAt`
 * è più vecchio di 45 giorni. Il refresh token dura 30 giorni e ruota a ogni uso: un client
 * usato di recente ha sempre un refresh token valido, quindi non viene mai eliminato.
 * Restituisce lo stato invariato (stessa referenza) se non c'è nulla da togliere.
 * Gli access token di un client inattivo non servono: durano 1 ora e nascono sempre insieme
 * a un refresh token valido, che un client inattivo non ha.
 */
export const pruneStale = (state: WebeepState, now: number): WebeepState => {
  const hasValidRefresh = (clientId: string): boolean =>
    state.refreshTokens.some((record) => record.clientId === clientId && record.expiresAt > now);
  const isIdle = (client: OAuthClient): boolean =>
    now - client.createdAt > IDLE_CLIENT_TTL_MS && !hasValidRefresh(client.clientId);
  const clients = state.clients.filter((client) => !isIdle(client));
  const refreshTokens = activeRefreshTokens(state.refreshTokens, now);
  if (clients.length === state.clients.length && refreshTokens.length === state.refreshTokens.length) return state;
  return { ...state, clients, refreshTokens };
};

/** Valore del Bearer, con schema case-insensitive; null se l'header è assente o malformato. */
const parseBearer = (header: string | null): string | null => {
  if (header === null) return null;
  const [scheme, value, ...rest] = header.trim().split(BEARER_SEPARATOR);
  if (scheme === undefined || value === undefined || rest.length > 0) return null;
  return scheme.toLowerCase() === BEARER_SCHEME && value.length > 0 ? value : null;
};

/** Emette un access token, valido 1 ora e solo in memoria. Restituisce il token in chiaro. */
export const issueAccessToken = async (ctx: OAuthContext, clientId: string): Promise<string> => {
  const token = randomBase64Url(TOKEN_BYTES);
  const hash = await sha256Hex(token);
  const now = Date.now();
  pruneExpired(ctx.accessTokens, now);
  ctx.accessTokens.set(hash, { clientId, expiresAt: now + ACCESS_TOKEN_TTL_MS });
  return token;
};

/** Emette un refresh token e salva nello stato solo il suo hash. Scrive su disco prima di restituirlo. */
export const issueRefreshToken = async (ctx: OAuthContext, clientId: string): Promise<string> => {
  const token = randomBase64Url(TOKEN_BYTES);
  const hash = await sha256Hex(token);
  const now = Date.now();
  await ctx.store.update((state) =>
    pruneStale(
      {
        ...state,
        refreshTokens: [...state.refreshTokens, { hash, clientId, expiresAt: now + REFRESH_TOKEN_TTL_MS }],
      },
      now,
    ),
  );
  return token;
};

/**
 * Rotazione del refresh token: il vecchio hash esce dallo stato, ne entra uno nuovo.
 * Il controllo e la sostituzione avvengono nella stessa `update`, che è serializzata: due
 * richieste concorrenti con lo stesso token non possono entrambe riuscire.
 * Restituisce il nuovo token in chiaro, o null se il token non è valido per questo client.
 */
export const rotateRefreshToken = async (
  ctx: OAuthContext,
  presentedHash: string,
  clientId: string,
): Promise<string | null> => {
  const token = randomBase64Url(TOKEN_BYTES);
  const nextHash = await sha256Hex(token);
  const now = Date.now();
  const outcome = { rotated: false };
  await ctx.store.update((state) => {
    const current = state.refreshTokens.find((record) => record.hash === presentedHash);
    if (current === undefined || current.clientId !== clientId || current.expiresAt <= now) {
      return state;
    }
    if (!clientKnown(state.clients, clientId)) {
      return state;
    }
    outcome.rotated = true;
    return pruneStale(
      {
        ...state,
        refreshTokens: [
          ...state.refreshTokens.filter((record) => record.hash !== presentedHash),
          { hash: nextHash, clientId, expiresAt: now + REFRESH_TOKEN_TTL_MS },
        ],
      },
      now,
    );
  });
  return outcome.rotated ? token : null;
};

/** Revoca un refresh token dal suo hash. Non scrive su disco se il token non esiste. */
export const revokeRefreshToken = async (ctx: OAuthContext, hash: string): Promise<void> => {
  const state = await ctx.store.read();
  if (!state.refreshTokens.some((record) => record.hash === hash)) return;
  const now = Date.now();
  await ctx.store.update((current) => ({
    ...current,
    refreshTokens: activeRefreshTokens(current.refreshTokens, now).filter((record) => record.hash !== hash),
  }));
};

/** Toglie dalla memoria gli access token dei client indicati (usato quando un client viene eliminato). */
export const purgeAccessTokensOf = (ctx: OAuthContext, clientIds: readonly string[]): void => {
  ctx.accessTokens.forEach((record, hash) => {
    if (clientIds.includes(record.clientId)) ctx.accessTokens.delete(hash);
  });
};

/** true se l'header porta un access token valido e non scaduto. */
export const verifyAccessToken = async (ctx: OAuthContext, authorizationHeader: string | null): Promise<boolean> => {
  const token = parseBearer(authorizationHeader);
  if (token === null) return false;
  const hash = await sha256Hex(token);
  const record = ctx.accessTokens.get(hash);
  if (record === undefined) return false;
  if (record.expiresAt <= Date.now()) {
    ctx.accessTokens.delete(hash);
    return false;
  }
  return true;
};

/**
 * Revoca tutto: refresh token nello stato (scritto su disco), access token e codici in
 * memoria. La memoria si svuota per prima: anche se la scrittura fallisce, i token in
 * memoria non restano validi.
 */
export const revokeAllTokens = async (ctx: OAuthContext): Promise<void> => {
  ctx.accessTokens.clear();
  ctx.codes.clear();
  await ctx.store.update((state) => ({ ...state, refreshTokens: [] }));
};
