/*
 * CORS per i client nel browser (contratto v3, D9). Solo su alcuni percorsi: gli altri
 * (`/authorize`, `/pair`, `/oidc/*`, `/`) non hanno intestazioni CORS.
 *
 * Niente cookie: i token sono Bearer, quindi non serve `Access-Control-Allow-Credentials`
 * e non va mai impostato. Il wrapper sta nel router, così i gestori non lo conoscono.
 */
import {
  AUTHORIZATION_SERVER_PATH,
  PROTECTED_RESOURCE_ALIAS_PATH,
  PROTECTED_RESOURCE_PATH,
  REGISTER_PATH,
  REVOKE_PATH,
  TOKEN_PATH,
} from '../oauth/constants.js';
import { MCP_PATH } from './paths.js';
import { emptyResponse } from './responses.js';

export type CorsPolicy = {
  /** Valore di `Access-Control-Allow-Methods` nel preflight. */
  readonly allowMethods: string;
  /** Intestazioni di risposta che il browser può leggere: solo su `/mcp`. */
  readonly exposeHeaders: string | undefined;
};

const ALLOW_ORIGIN_NAME = 'Access-Control-Allow-Origin';
const ALLOW_METHODS_NAME = 'Access-Control-Allow-Methods';
const ALLOW_HEADERS_NAME = 'Access-Control-Allow-Headers';
const EXPOSE_HEADERS_NAME = 'Access-Control-Expose-Headers';
const MAX_AGE_NAME = 'Access-Control-Max-Age';

const ALLOW_ORIGIN_VALUE = '*';
const ALLOW_HEADERS_VALUE = 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID';
// Un browser può cachare il preflight per 10 minuti.
const MAX_AGE_SECONDS = 600;
const MCP_EXPOSE_HEADERS = 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version';

const READ_METHODS = 'GET, OPTIONS';
const WRITE_METHODS = 'POST, OPTIONS';
const MCP_METHODS = 'POST, GET, DELETE, OPTIONS';

const READ_POLICY: CorsPolicy = { allowMethods: READ_METHODS, exposeHeaders: undefined };
const WRITE_POLICY: CorsPolicy = { allowMethods: WRITE_METHODS, exposeHeaders: undefined };
const MCP_POLICY: CorsPolicy = { allowMethods: MCP_METHODS, exposeHeaders: MCP_EXPOSE_HEADERS };

const POLICIES: ReadonlyMap<string, CorsPolicy> = new Map<string, CorsPolicy>([
  [PROTECTED_RESOURCE_PATH, READ_POLICY],
  [PROTECTED_RESOURCE_ALIAS_PATH, READ_POLICY],
  [AUTHORIZATION_SERVER_PATH, READ_POLICY],
  [REGISTER_PATH, WRITE_POLICY],
  [TOKEN_PATH, WRITE_POLICY],
  [REVOKE_PATH, WRITE_POLICY],
  [MCP_PATH, MCP_POLICY],
]);

/** Politica CORS del percorso, oppure undefined se il percorso non ne ha. */
export const corsPolicyFor = (pathname: string): CorsPolicy | undefined => POLICIES.get(pathname);

/** Risposta al preflight `OPTIONS`: 204 senza corpo. */
export const corsPreflightResponse = (policy: CorsPolicy): Response =>
  emptyResponse(204, {
    [ALLOW_ORIGIN_NAME]: ALLOW_ORIGIN_VALUE,
    [ALLOW_METHODS_NAME]: policy.allowMethods,
    [ALLOW_HEADERS_NAME]: ALLOW_HEADERS_VALUE,
    [MAX_AGE_NAME]: String(MAX_AGE_SECONDS),
  });

/** Aggiunge le intestazioni CORS a una risposta. Ne crea una copia: gli header originali possono essere immutabili. */
export const withCors = (response: Response, policy: CorsPolicy): Response => {
  const headers = new Headers(response.headers);
  headers.set(ALLOW_ORIGIN_NAME, ALLOW_ORIGIN_VALUE);
  if (policy.exposeHeaders !== undefined) headers.set(EXPOSE_HEADERS_NAME, policy.exposeHeaders);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};
