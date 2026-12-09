/*
 * `POST /register` (RFC 7591, docs/SERVER.md §5.2). Endpoint aperto: la protezione è il
 * consenso dato in `/authorize`. Oltre il tetto (50) escono prima i client senza refresh token
 * validi, poi i più vecchi, con i loro refresh token e i loro access token in memoria (D8):
 * Gemini CLI si ri-registra a ogni autenticazione e non deve buttare fuori gli altri client.
 */
import { z } from 'zod';
import { randomBase64Url } from '../crypto.js';
import { jsonResponse } from '../http/responses.js';
import type { OAuthClient, RefreshTokenRecord } from '../state/schema.js';
import {
  CLIENT_ID_BYTES,
  GRANT_AUTHORIZATION_CODE,
  GRANT_REFRESH_TOKEN,
  MAX_CLIENT_NAME_LENGTH,
  MAX_REDIRECT_URIS,
  MAX_REGISTERED_CLIENTS,
  MS_PER_SECOND,
  RESPONSE_TYPE_CODE,
  TOKEN_AUTH_METHOD_NONE,
} from './constants.js';
import type { Route } from './context.js';
import { isAllowedRedirectUri } from './redirect-uri.js';
import { normalizeName, readJsonBody } from './params.js';
import { oauthError } from './responses.js';
import { purgeAccessTokensOf, pruneStale } from './tokens.js';

const registrationSchema = z.object({
  client_name: z.string().max(MAX_CLIENT_NAME_LENGTH).optional(),
  redirect_uris: z.array(z.string()).min(1).max(MAX_REDIRECT_URIS),
  token_endpoint_auth_method: z.literal(TOKEN_AUTH_METHOD_NONE).optional(),
  grant_types: z.array(z.enum([GRANT_AUTHORIZATION_CODE, GRANT_REFRESH_TOKEN])).optional(),
  response_types: z.array(z.literal(RESPONSE_TYPE_CODE)).optional(),
  // Accettato e ignorato: il connettore concede sempre webeep:read (D5).
  scope: z.unknown().optional(),
});

/**
 * Client da eliminare per tornare al tetto: prima quelli senza refresh token validi, dal più
 * vecchio; poi i più vecchi in assoluto. Il client appena registrato non è tra i candidati.
 */
const selectEvictions = (
  clients: readonly OAuthClient[],
  refreshTokens: readonly RefreshTokenRecord[],
  now: number,
): readonly string[] => {
  const excess = Math.max(0, clients.length + 1 - MAX_REGISTERED_CLIENTS);
  const hasValidRefresh = (clientId: string): boolean =>
    refreshTokens.some((record) => record.clientId === clientId && record.expiresAt > now);
  const oldestFirst = (left: OAuthClient, right: OAuthClient): number => left.createdAt - right.createdAt;
  const idle = clients.filter((client) => !hasValidRefresh(client.clientId)).sort(oldestFirst);
  const active = clients.filter((client) => hasValidRefresh(client.clientId)).sort(oldestFirst);
  return [...idle, ...active].slice(0, excess).map((client) => client.clientId);
};

export const registerRoute: Route = async (ctx, request) => {
  const parsed = registrationSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) return oauthError(400, 'invalid_client_metadata', 'metadati di registrazione non validi');
  const body = parsed.data;
  if (!body.redirect_uris.every(isAllowedRedirectUri)) {
    return oauthError(
      400,
      'invalid_redirect_uri',
      'redirect_uri non ammesso: serve https, oppure http su localhost, 127.0.0.1 o [::1], senza frammento',
    );
  }

  const now = Date.now();
  const clientId = randomBase64Url(CLIENT_ID_BYTES);
  const clientName = normalizeName(body.client_name);
  const client: OAuthClient = { clientId, clientName, redirectUris: body.redirect_uris, createdAt: now };

  // Ids dei client eliminati per superare il tetto: serve dopo l'update per ripulire la memoria.
  const outcome: { evicted: readonly string[] } = { evicted: [] };
  // Prima si tolgono i client inattivi (docs/SERVER.md §5.2), poi si applica il tetto.
  await ctx.store.update((state) => {
    const fresh = pruneStale(state, now);
    const evicted = selectEvictions(fresh.clients, fresh.refreshTokens, now);
    outcome.evicted = evicted;
    return {
      ...fresh,
      clients: [...fresh.clients.filter((known) => !evicted.includes(known.clientId)), client],
      refreshTokens: fresh.refreshTokens.filter((record) => !evicted.includes(record.clientId)),
    };
  });
  purgeAccessTokensOf(ctx, outcome.evicted);

  return jsonResponse(201, {
    client_id: clientId,
    client_id_issued_at: Math.floor(now / MS_PER_SECOND),
    client_name: clientName,
    redirect_uris: body.redirect_uris,
    token_endpoint_auth_method: TOKEN_AUTH_METHOD_NONE,
    grant_types: body.grant_types ?? [GRANT_AUTHORIZATION_CODE, GRANT_REFRESH_TOKEN],
    response_types: body.response_types ?? [RESPONSE_TYPE_CODE],
  });
};
