import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig, type Config } from '../config.js';
import type { Oidc } from '../oidc/index.js';
import type { OidcContinuation, OidcPurpose } from '../oidc/types.js';
import { createStateManager } from '../state/manager.js';
import type { StateStore } from '../state/store.js';
import { createApp, type App } from './app.js';

// Il login Authentik è finto: la continuazione registrata riceve subito un'identità di prova.
// Il resto del router (register, authorize, consenso, token) è quello reale.
vi.mock('../oidc/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../oidc/index.js')>();
  const continuations = new Map<OidcPurpose, OidcContinuation<OidcPurpose>>();
  const oidc: Oidc = {
    startLogin: async (purpose, payload) => {
      const continuation = continuations.get(purpose);
      if (continuation === undefined) throw new Error(`continuazione assente: ${purpose}`);
      return continuation(payload, { sub: 'utente-di-prova', name: 'Mario Rossi' }, { clientIp: '203.0.113.7' });
    },
    registerContinuation: (purpose, handler) => {
      // Cast giustificato come in oidc/index.ts: ogni handler riceve solo il payload del proprio purpose.
      continuations.set(purpose, handler as OidcContinuation<OidcPurpose>);
    },
    handle: async () => null,
  };
  return { ...actual, createOidc: (): Oidc => oidc };
});

const BASE = 'https://server.example.it';
const MCP_URL = `${BASE}/mcp`;
const RESOURCE_METADATA_URL = `${BASE}/.well-known/oauth-protected-resource/mcp`;
const AUTHORIZATION_SERVER_URL = `${BASE}/.well-known/oauth-authorization-server`;
const CLIENT_IP = '203.0.113.7';
const REDIRECT_URI = 'http://localhost:3333/callback';
const STATE_VALUE = 'stato-di-prova';
const WRONG_TOKEN = 'token-sbagliato-di-prova';
const SECRET_KEY_BYTES = 32;
const SECRET_KEY_FILL = 7;
const CONSENT_FIELD = 'name="consent" value="';
const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';
const JSON_CONTENT_TYPE = 'application/json';
const MCP_PROTOCOL_VERSION = '2025-11-25';
const WEBEEP_SCOPE = 'webeep:read';
const ORIGIN_HEADER = 'Access-Control-Allow-Origin';
const EXPOSE_HEADERS = 'Access-Control-Expose-Headers';
const ALLOW_METHODS = 'Access-Control-Allow-Methods';
const ALLOW_HEADERS = 'Access-Control-Allow-Headers';
const MAX_AGE = 'Access-Control-Max-Age';
const CREDENTIALS_HEADER = 'Access-Control-Allow-Credentials';
const CORS_ALLOW_HEADERS = 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID';
const MCP_EXPOSE_HEADERS = 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version';

const createConfig = (): Config =>
  loadConfig({
    WEBEEP_PUBLIC_URL: BASE,
    WEBEEP_SECRET_KEY: Buffer.alloc(SECRET_KEY_BYTES, SECRET_KEY_FILL).toString('base64'),
    WEBEEP_OIDC_ISSUER: 'https://auth.example.it/application/o/webeep',
    WEBEEP_OIDC_CLIENT_ID: 'webeep-server-di-prova',
    WEBEEP_OIDC_CLIENT_SECRET: 'segreto-client-di-prova',
  });

const createMemoryStore = (): StateStore => {
  let stored: Uint8Array | null = null;
  return {
    get: async () => stored,
    put: async (bytes) => {
      stored = bytes;
    },
  };
};

const createTestApp = async (): Promise<App> => {
  const store = await createStateManager({
    store: createMemoryStore(),
    secretKey: new Uint8Array(SECRET_KEY_BYTES).fill(SECRET_KEY_FILL),
  });
  return createApp({ config: createConfig(), store });
};

const send = (app: App, request: Request): Promise<Response> => app.handle(request, { clientIp: CLIENT_IP });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const jsonOf = async (response: Response): Promise<Record<string, unknown>> => {
  const value: unknown = await response.json();
  if (!isRecord(value)) throw new Error('il corpo JSON non è un oggetto');
  return value;
};

const stringField = (body: Record<string, unknown>, name: string): string => {
  const value = body[name];
  if (typeof value !== 'string') throw new Error(`campo ${name} assente o non stringa`);
  return value;
};

/** Token CSRF del consenso, letto dal campo nascosto della pagina. */
const consentTokenOf = (html: string): string => {
  const start = html.indexOf(CONSENT_FIELD);
  if (start < 0) throw new Error('token di consenso assente nella pagina');
  const valueStart = start + CONSENT_FIELD.length;
  return html.slice(valueStart, html.indexOf('"', valueStart));
};

const formPost = (path: string, fields: Record<string, string>): Request =>
  new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': FORM_CONTENT_TYPE },
    body: new URLSearchParams(fields).toString(),
  });

const jsonPost = (path: string, body: unknown): Request =>
  new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify(body),
  });

const mcpInitialize = (token: string): Request =>
  new Request(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': JSON_CONTENT_TYPE,
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'client-di-prova', version: '1.0.0' },
      },
    }),
  });

/** Percorre tutto il flusso OAuth sul router reale e restituisce un access token valido. */
const issueAccessToken = async (app: App): Promise<string> => {
  const registered = await send(app, jsonPost('/register', { redirect_uris: [REDIRECT_URI], client_name: 'Client di prova' }));
  expect(registered.status).toBe(201);
  const clientId = stringField(await jsonOf(registered), 'client_id');

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: STATE_VALUE,
  });
  const page = await send(app, new Request(`${BASE}/authorize?${query.toString()}`));
  expect(page.status).toBe(200);

  const decision = await send(
    app,
    formPost('/authorize/consent', { consent: consentTokenOf(await page.text()), decision: 'allow' }),
  );
  expect(decision.status).toBe(302);
  const code = new URL(decision.headers.get('Location') ?? '').searchParams.get('code');
  if (code === null) throw new Error('codice assente nel redirect');

  const tokens = await send(
    app,
    formPost('/token', {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    }),
  );
  expect(tokens.status).toBe(200);
  return stringField(await jsonOf(tokens), 'access_token');
};

describe('router HTTP: protezione di /mcp (D1)', () => {
  it('HEAD senza token risponde 401 con WWW-Authenticate, senza errore', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(MCP_URL, { method: 'HEAD' }));
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe(
      `Bearer resource_metadata="${RESOURCE_METADATA_URL}", scope="${WEBEEP_SCOPE}"`,
    );
  });

  it('GET senza token risponde 401, non 405', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(MCP_URL, { method: 'GET' }));
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain('resource_metadata=');
  });

  it('POST con token sbagliato risponde 401 con invalid_token', async () => {
    const app = await createTestApp();
    const response = await send(app, mcpInitialize(WRONG_TOKEN));
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe(
      `Bearer error="invalid_token", error_description="token non valido o scaduto", resource_metadata="${RESOURCE_METADATA_URL}", scope="${WEBEEP_SCOPE}"`,
    );
  });

  it('GET con token valido risponde 405 con Allow: POST', async () => {
    const app = await createTestApp();
    const token = await issueAccessToken(app);
    const response = await send(app, new Request(MCP_URL, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
  });

  it('HEAD con token valido risponde 405 con Allow: POST', async () => {
    const app = await createTestApp();
    const token = await issueAccessToken(app);
    const response = await send(app, new Request(MCP_URL, { method: 'HEAD', headers: { Authorization: `Bearer ${token}` } }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
  });

  it('POST con token valido arriva al server MCP', async () => {
    const app = await createTestApp();
    const token = await issueAccessToken(app);
    const response = await send(app, mcpInitialize(token));
    expect(response.status).toBe(200);
  });
});

describe('router HTTP: CORS per i client nel browser (D9)', () => {
  it('preflight su /token risponde 204 con le intestazioni CORS, senza credenziali', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(`${BASE}/token`, { method: 'OPTIONS' }));
    expect(response.status).toBe(204);
    expect(response.headers.get(ORIGIN_HEADER)).toBe('*');
    expect(response.headers.get(ALLOW_METHODS)).toBe('POST, OPTIONS');
    expect(response.headers.get(ALLOW_HEADERS)).toBe(CORS_ALLOW_HEADERS);
    expect(response.headers.get(MAX_AGE)).toBe('600');
    expect(response.headers.get(CREDENTIALS_HEADER)).toBeNull();
  });

  it('preflight su /mcp risponde 204 senza autenticazione e con i metodi del connettore', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(MCP_URL, { method: 'OPTIONS' }));
    expect(response.status).toBe(204);
    expect(response.headers.get(ORIGIN_HEADER)).toBe('*');
    expect(response.headers.get(ALLOW_METHODS)).toBe('POST, GET, DELETE, OPTIONS');
    expect(response.headers.get(ALLOW_HEADERS)).toBe(CORS_ALLOW_HEADERS);
    expect(response.headers.get(CREDENTIALS_HEADER)).toBeNull();
  });

  it('i metadati OAuth hanno Access-Control-Allow-Origin', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(AUTHORIZATION_SERVER_URL));
    expect(response.status).toBe(200);
    expect(response.headers.get(ORIGIN_HEADER)).toBe('*');
    expect(response.headers.get(EXPOSE_HEADERS)).toBeNull();
  });

  it('la 401 di /mcp espone WWW-Authenticate al browser', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(MCP_URL, { method: 'HEAD' }));
    expect(response.headers.get(ORIGIN_HEADER)).toBe('*');
    expect(response.headers.get(EXPOSE_HEADERS)).toBe(MCP_EXPOSE_HEADERS);
  });

  it('/authorize non ha intestazioni CORS', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(`${BASE}/authorize`));
    expect(response.headers.get(ORIGIN_HEADER)).toBeNull();
  });
});

describe('router HTTP: pagina di collegamento (D10)', () => {
  it('GET / risponde 200 con una pagina HTML', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(`${BASE}/`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(await response.text()).toContain(MCP_URL);
  });

  it('gli altri metodi su / rispondono 405 con Allow: GET', async () => {
    const app = await createTestApp();
    const response = await send(app, new Request(`${BASE}/`, { method: 'POST' }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET');
  });
});
