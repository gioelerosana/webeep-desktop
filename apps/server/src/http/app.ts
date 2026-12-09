/*
 * Router del nucleo: `handle(request, ctx)` di docs/SERVER.md.
 *
 * Ordine: CORS (solo preflight e intestazioni sui percorsi di cors.ts) → corpo (limite 1 MB)
 * → `/` (pagina di collegamento) → `/healthz` → `/pair` → OAuth (metadati, /register,
 * /authorize, /token, /revoke) → `/mcp` (token, poi metodo) → 404.
 * Non lancia mai: un errore imprevisto diventa 500 senza dettagli.
 */
import { landingPageResponse } from './landing.js';
import type { Config } from '../config.js';
import { createMcpHandler } from '../mcp/index.js';
import { createOAuth, type OAuth } from '../oauth/index.js';
import { createOidc, type Oidc } from '../oidc/index.js';
import { createPair, type Pair } from '../pair.js';
import type { StateManager } from '../state/manager.js';
import { mcpUnauthorizedResponse } from './challenge.js';
import { corsPolicyFor, corsPreflightResponse, withCors } from './cors.js';
import { bufferRequestBody } from './body.js';
import { HEALTH_PATH, MCP_PATH, PAIR_PATH, PAIR_START_PATH, ROOT_PATH } from './paths.js';
import { createRateLimiter } from './rate-limiter.js';
import { emptyResponse, errorResponse, jsonResponse, textResponse } from './responses.js';
import type { Handler, RequestContext } from './types.js';

export type AppDeps = {
  readonly config: Config;
  readonly store: StateManager;
};

export type App = {
  readonly handle: Handler;
};

const HEALTH_BODY = 'ok';
const AUTHORIZATION_HEADER = 'authorization';
const ROOT_METHODS = 'GET';
const PAIR_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'DELETE']);
// 5 fallimenti in 15 minuti per IP, per /pair.
const MAX_FAILED_ATTEMPTS = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const PAYLOAD_TOO_LARGE_CODE = 'payload_too_large';
const INTERNAL_ERROR_CODE = 'internal';

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

export const createApp = (deps: AppDeps): App => {
  const { config, store } = deps;
  const pairRateLimiter = createRateLimiter({ windowMs: FAILURE_WINDOW_MS, max: MAX_FAILED_ATTEMPTS });

  const oidc: Oidc = createOidc({ config });
  const oauth: OAuth = createOAuth({ config, store, oidc });
  const pair: Pair = createPair({ config, store, rateLimiter: pairRateLimiter, oauth, oidc });
  const mcp = createMcpHandler({ config, store });

  const handleMcp = async (request: Request): Promise<Response> => {
    // Il token si controlla prima del metodo (D1): HEAD e GET senza credenziali ricevono 401
    // con WWW-Authenticate, che i client leggono solo con il 401.
    const authorization = request.headers.get(AUTHORIZATION_HEADER);
    const authorized = await oauth.verifyAccessToken(authorization);
    if (!authorized) return mcpUnauthorizedResponse(config.publicUrl, authorization !== null);
    if (request.method !== 'POST') return emptyResponse(405, { Allow: 'POST' });
    return mcp.handle(request);
  };

  const route = async (request: Request, ctx: RequestContext): Promise<Response> => {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === ROOT_PATH) {
      return request.method === 'GET'
        ? landingPageResponse(config.publicUrl)
        : emptyResponse(405, { Allow: ROOT_METHODS });
    }

    if (pathname === HEALTH_PATH) {
      return request.method === 'GET' ? textResponse(200, HEALTH_BODY) : emptyResponse(405, { Allow: 'GET' });
    }

    if (pathname === PAIR_PATH) {
      if (!PAIR_METHODS.has(request.method)) return emptyResponse(405, { Allow: 'GET, POST, DELETE' });
      return pair.handle(request, ctx);
    }

    if (pathname === PAIR_START_PATH) {
      if (request.method !== 'GET') return emptyResponse(405, { Allow: 'GET' });
      return pair.start(request);
    }

    // Il callback OIDC è di questo router: prima di OAuth, che non conosce `/oidc/callback`.
    const oidcResponse = await oidc.handle(request, ctx);
    if (oidcResponse !== null) return oidcResponse;

    const oauthResponse = await oauth.handle(request, ctx);
    if (oauthResponse !== null) return oauthResponse;

    if (pathname === MCP_PATH) return handleMcp(request);

    return emptyResponse(404);
  };

  /** Risposta del router senza CORS: corpo letto con il limite, errori imprevisti come 500. */
  const respond = async (request: Request, ctx: RequestContext): Promise<Response> => {
    try {
      const buffered = await bufferRequestBody(request);
      if (buffered === null) return jsonResponse(413, { error: PAYLOAD_TOO_LARGE_CODE });
      return await route(buffered, ctx);
    } catch (error) {
      // Si registra solo il nome della classe dell'errore: mai messaggi o dati della richiesta.
      console.error(`errore interno: ${errorName(error)}`);
      return errorResponse(500, INTERNAL_ERROR_CODE);
    }
  };

  const handle: Handler = async (request, ctx) => {
    const policy = corsPolicyFor(new URL(request.url).pathname);
    // Il preflight non porta credenziali né corpo: si risponde prima di ogni altro controllo.
    if (policy !== undefined && request.method === 'OPTIONS') return corsPreflightResponse(policy);
    const response = await respond(request, ctx);
    return policy === undefined ? response : withCors(response, policy);
  };

  return { handle };
};

