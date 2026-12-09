/*
 * `GET /authorize` (docs/SERVER.md §5.3) e `POST /authorize/consent` (§5.4).
 *
 * Due classi di errore, come chiede la RFC 6749 §4.1.2.1:
 * - client o redirect_uri non validi: pagina di errore, MAI redirect (anti open redirect);
 * - tutto il resto: redirect 302 verso il redirect_uri richiesto, con `error`, `iss` (RFC 9207)
 *   e `state`.
 *
 * Flusso: `/authorize` valida e avvia il login Authentik (purpose `claude-authorize`). Dopo il
 * login, la continuazione mostra la pagina di consenso con un token CSRF monouso. Solo il POST
 * del consenso, con quel token e `decision=allow`, emette il codice di autorizzazione.
 */
import type { ClaudeAuthorizePayload, OidcContinuation, OidcIdentity } from '../oidc/index.js';
import { randomBase64Url, sha256Hex } from '../crypto.js';
import type { RequestContext } from '../http/types.js';
import {
  AUTHORIZATION_CODE_BYTES,
  AUTHORIZATION_CODE_TTL_MS,
  CODE_CHALLENGE_METHOD_S256,
  CONSENT_TOKEN_BYTES,
  CONSENT_TTL_MS,
  DECISION_ALLOW,
  DECISION_DENY,
  ERROR_ACCESS_DENIED,
  ISS_PARAM,
  RESPONSE_TYPE_CODE,
  STATE_PARAM,
} from './constants.js';
import type { OAuthContext, Route } from './context.js';
import { resolveClient } from './clients.js';
import { verifiedHostOf } from './client-metadata.js';
import { consentPageResponse, errorPageResponse } from './html.js';
import { isPkceValue, isRepeated, singleValue } from './params.js';
import { redirectResponse } from './responses.js';
import { isLoopbackUri, redirectUriMatches } from './redirect-uri.js';
import { pruneExpired } from './tokens.js';
import { byMethod } from './route.js';

const SINGLE_VALUED_PARAMS: readonly string[] = [
  'response_type',
  'code_challenge',
  'code_challenge_method',
  STATE_PARAM,
  'resource',
];

const UNNAMED_USER = 'utente Authentik';
// Titoli delle pagine di errore: in minuscolo, come le altre frasi dell'interfaccia.
const INVALID_REQUEST_TITLE = 'richiesta non valida';
const CONSENT_EXPIRED_TITLE = 'richiesta scaduta';
const RATE_LIMITED_TITLE = 'troppe richieste';
// Messaggi neutri: il client che ha avviato il collegamento può essere qualsiasi app, non solo Claude.
const CONSENT_EXPIRED_MESSAGE = 'richiesta scaduta: riprova il collegamento dal client';
const INVALID_DECISION_MESSAGE = 'richiesta non valida: riprova il collegamento dal client';
const ACCESS_DENIED_DESCRIPTION = "l'utente ha negato l'accesso";
const UNREGISTERED_MESSAGE =
  "Il client o l'indirizzo di ritorno non sono registrati. L'autorizzazione non può proseguire.";
const RATE_LIMITED_MESSAGE = 'Troppi client da verificare in poco tempo: riprova tra un minuto.';

type AuthorizeCheck =
  | { readonly kind: 'ok'; readonly request: ClaudeAuthorizePayload }
  | { readonly kind: 'unregistered' }
  | { readonly kind: 'rate-limited' }
  | {
      readonly kind: 'redirect-error';
      readonly redirectUri: string;
      readonly state: string | undefined;
      readonly error: string;
      readonly description: string;
    };

/** Valida i parametri nell'ordine di docs/SERVER.md §5.3. */
const checkAuthorizeRequest = async (
  ctx: OAuthContext,
  params: URLSearchParams,
  requestContext: RequestContext,
): Promise<AuthorizeCheck> => {
  const clientId = singleValue(params, 'client_id');
  const redirectUri = singleValue(params, 'redirect_uri');
  if (clientId === undefined || redirectUri === undefined) return { kind: 'unregistered' };

  const lookup = await resolveClient(ctx, clientId, requestContext.clientIp);
  if (lookup.kind === 'rate-limited') return { kind: 'rate-limited' };
  if (lookup.kind === 'unknown') return { kind: 'unregistered' };
  const client = lookup.client;
  if (!client.redirectUris.some((registered) => redirectUriMatches(registered, redirectUri))) {
    return { kind: 'unregistered' };
  }

  const stateValue = singleValue(params, STATE_PARAM);
  const redirectError = (error: string, description: string): AuthorizeCheck => ({
    kind: 'redirect-error',
    redirectUri,
    state: stateValue,
    error,
    description,
  });

  if (SINGLE_VALUED_PARAMS.some((name) => isRepeated(params, name))) {
    return redirectError('invalid_request', 'parametro ripetuto');
  }
  const responseType = singleValue(params, 'response_type');
  if (responseType === undefined) return redirectError('invalid_request', 'response_type mancante');
  if (responseType !== RESPONSE_TYPE_CODE) {
    return redirectError('unsupported_response_type', 'è supportato solo response_type=code');
  }
  const codeChallenge = singleValue(params, 'code_challenge');
  if (codeChallenge === undefined || !isPkceValue(codeChallenge)) {
    return redirectError('invalid_request', 'code_challenge mancante o non valido');
  }
  if (singleValue(params, 'code_challenge_method') !== CODE_CHALLENGE_METHOD_S256) {
    return redirectError('invalid_request', 'code_challenge_method deve essere S256');
  }
  const resource = singleValue(params, 'resource');
  if (resource !== undefined && resource !== ctx.config.resourceUrl) {
    return redirectError('invalid_target', 'resource non corrisponde a questo server');
  }

  // `scope` è facoltativo e i valori sconosciuti si ignorano (D5): il connettore concede sempre webeep:read.
  return {
    kind: 'ok',
    request: { clientId, clientName: client.clientName, redirectUri, codeChallenge, resource, state: stateValue },
  };
};

/**
 * Redirect verso il redirect_uri richiesto, con i campi dati, `iss` (RFC 9207, D4) e, se
 * presente, `state`. `iss` è sempre l'URL pubblico del server.
 */
const redirectTo = (
  ctx: OAuthContext,
  redirectUri: string,
  state: string | undefined,
  fields: readonly (readonly [name: string, value: string])[],
): Response => {
  const location = new URL(redirectUri);
  fields.forEach(([name, value]) => location.searchParams.append(name, value));
  location.searchParams.append(ISS_PARAM, ctx.config.publicUrl);
  if (state !== undefined) location.searchParams.append(STATE_PARAM, state);
  return redirectResponse(location.toString());
};

const rejectionResponse = (ctx: OAuthContext, check: Exclude<AuthorizeCheck, { readonly kind: 'ok' }>): Response => {
  if (check.kind === 'unregistered') return errorPageResponse(400, INVALID_REQUEST_TITLE, UNREGISTERED_MESSAGE);
  if (check.kind === 'rate-limited') return errorPageResponse(429, RATE_LIMITED_TITLE, RATE_LIMITED_MESSAGE);
  return redirectTo(ctx, check.redirectUri, check.state, [
    ['error', check.error],
    ['error_description', check.description],
  ]);
};

/** Nome mostrato nel consenso: quello Authentik, altrimenti l'email, altrimenti un testo di ripiego. */
const userLabel = (identity: OidcIdentity): string => identity.name ?? identity.email ?? UNNAMED_USER;

/**
 * Continuazione del login `claude-authorize` (docs/SERVER.md §10.2, passo 9): salva i parametri
 * validati sotto un token CSRF monouso e mostra la pagina di consenso.
 */
export const createConsentContinuation =
  (ctx: OAuthContext): OidcContinuation<'claude-authorize'> =>
  async (payload, identity) => {
    const consentToken = randomBase64Url(CONSENT_TOKEN_BYTES);
    const now = Date.now();
    pruneExpired(ctx.consents, now);
    ctx.consents.set(consentToken, { params: payload, expiresAt: now + CONSENT_TTL_MS });
    const redirect = new URL(payload.redirectUri);
    return consentPageResponse(200, {
      clientName: payload.clientName,
      redirectHost: redirect.host,
      isLoopback: isLoopbackUri(payload.redirectUri),
      verifiedClientHost: verifiedHostOf(payload.clientId),
      userLabel: userLabel(identity),
      consentToken,
    });
  };

const authorizeGet: Route = async (ctx, request, requestContext) => {
  const check = await checkAuthorizeRequest(ctx, new URL(request.url).searchParams, requestContext);
  if (check.kind !== 'ok') return rejectionResponse(ctx, check);
  return ctx.oidc.startLogin('claude-authorize', check.request);
};

/**
 * Risposta al consenso (docs/SERVER.md §5.4). Il token è monouso: la voce esce dalla memoria
 * in ogni caso, anche se scaduta o con una decisione non valida.
 */
const consentPost: Route = async (ctx, request) => {
  const params = new URLSearchParams(await request.text());
  const token = singleValue(params, 'consent');
  const record = token === undefined ? undefined : ctx.consents.get(token);
  if (token !== undefined) ctx.consents.delete(token);
  if (record === undefined || record.expiresAt <= Date.now()) {
    return errorPageResponse(400, CONSENT_EXPIRED_TITLE, CONSENT_EXPIRED_MESSAGE);
  }

  const decision = singleValue(params, 'decision');
  if (decision !== DECISION_ALLOW && decision !== DECISION_DENY) {
    return errorPageResponse(400, INVALID_REQUEST_TITLE, INVALID_DECISION_MESSAGE);
  }

  const authorized = record.params;
  if (decision === DECISION_DENY) {
    return redirectTo(ctx, authorized.redirectUri, authorized.state, [
      ['error', ERROR_ACCESS_DENIED],
      ['error_description', ACCESS_DENIED_DESCRIPTION],
    ]);
  }

  const code = randomBase64Url(AUTHORIZATION_CODE_BYTES);
  const codeHash = await sha256Hex(code);
  const now = Date.now();
  pruneExpired(ctx.codes, now);
  ctx.codes.set(codeHash, {
    clientId: authorized.clientId,
    redirectUri: authorized.redirectUri,
    codeChallenge: authorized.codeChallenge,
    resource: authorized.resource,
    expiresAt: now + AUTHORIZATION_CODE_TTL_MS,
  });
  return redirectTo(ctx, authorized.redirectUri, authorized.state, [['code', code]]);
};

export const authorizeRoute: Route = byMethod([['GET', authorizeGet]]);
export const consentRoute: Route = byMethod([['POST', consentPost]]);
