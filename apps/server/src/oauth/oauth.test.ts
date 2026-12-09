import { createHash, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, type Config } from '../config.js';
import type { OidcContinuation, OidcIdentity, OidcPayload, OidcPurpose } from '../oidc/types.js';
import type { Oidc } from '../oidc/index.js';
import { createStateManager, type StateManager } from '../state/manager.js';
import type { StateStore } from '../state/store.js';
import { createOAuth, type OAuth } from './index.js';

const BASE = 'https://server.example.it';
const RESOURCE = `${BASE}/mcp`;
const ISSUER = 'https://auth.example.it/application/o/webeep/';
const AUTHENTIK_AUTHORIZE_URL = 'https://auth.example.it/application/o/authorize/';
const REDIRECT_URI = 'http://localhost:3333/callback';
const CLIENT_IP = '203.0.113.7';
const STATE_VALUE = 'stato-di-prova';
const CODE_TTL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_CLIENT_TTL_DAYS = 45;
const REFRESH_TOKEN_TTL_DAYS = 30;
const ROTATION_DAY = 20;
const PAST_REFRESH_EXPIRY_DAY = REFRESH_TOKEN_TTL_DAYS + 1;
const FIXED_NOW = Date.parse('2026-01-01T00:00:00Z');
const CONSENT_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_MS = 3600 * 1000;
const REGISTRATION_LIMIT = 50;
const CLIENT_METADATA_CACHE_TTL_MS = 10 * 60 * 1000;
const CLIENT_METADATA_FETCHES_PER_MINUTE = 10;
const CLIENT_METADATA_MAX_BYTES = 64 * 1024;
const LOOPBACK_OTHER_PORT_URI = 'http://localhost:55555/callback';
const SCOPE_READ = 'webeep:read';
const SECRET_KEY_BYTES = 32;
const SECRET_KEY_FILL = 7;
const METHOD_NOT_ALLOWED = 405;
const CONSENT_EXPIRED_MESSAGE = 'richiesta scaduta: riprova il collegamento dal client';
const INVALID_DECISION_MESSAGE = 'richiesta non valida: riprova il collegamento dal client';
const CSP_CONSENT = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";
const CONSENT_FIELD = 'name="consent" value="';
const IDENTITY: OidcIdentity = { sub: 'utente-1', name: 'Mario Rossi' };

const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';

const createConfig = (): Config =>
  loadConfig({
    WEBEEP_PUBLIC_URL: BASE,
    WEBEEP_SECRET_KEY: Buffer.alloc(SECRET_KEY_BYTES, SECRET_KEY_FILL).toString('base64'),
    WEBEEP_OIDC_ISSUER: ISSUER,
    WEBEEP_OIDC_CLIENT_ID: 'webeep-client-di-prova',
    WEBEEP_OIDC_CLIENT_SECRET: 'segreto-di-prova',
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

/**
 * Oidc finto: `startLogin` esegue subito la continuazione registrata, come se il login
 * Authentik fosse già riuscito con l'identità `identity`.
 */
const createInstantOidc = (identity: OidcIdentity = IDENTITY): Oidc => {
  const continuations = new Map<OidcPurpose, OidcContinuation<OidcPurpose>>();
  return {
    startLogin: async (purpose, payload) => {
      const continuation = continuations.get(purpose);
      if (continuation === undefined) throw new Error(`continuazione assente: ${purpose}`);
      // Cast giustificato come in oidc/index.ts: il payload arriva dal purpose con cui è stato avviato il login.
      return continuation(payload, identity, { clientIp: CLIENT_IP });
    },
    registerContinuation: (purpose, handler) => {
      // Cast giustificato come in oidc/index.ts: ogni handler riceve solo il payload del proprio purpose.
      continuations.set(purpose, handler as OidcContinuation<OidcPurpose>);
    },
    handle: async () => null,
  };
};

type LoginCall = { readonly purpose: OidcPurpose; readonly payload: OidcPayload[OidcPurpose] };

/** Oidc finto che registra la richiesta di login e risponde 302 verso Authentik. */
const createRedirectingOidc = (calls: LoginCall[]): Oidc => ({
  startLogin: async (purpose, payload) => {
    calls.push({ purpose, payload });
    return new Response(null, { status: 302, headers: { Location: AUTHENTIK_AUTHORIZE_URL } });
  },
  registerContinuation: () => undefined,
  handle: async () => null,
});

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

const pkcePair = (): { readonly verifier: string; readonly challenge: string } => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
};

/** Esegue le azioni una dopo l'altra: le richieste al server restano in ordine. */
const inSequence = <T>(items: readonly T[], action: (item: T) => Promise<void>): Promise<void> =>
  items.reduce<Promise<void>>(async (previous, item) => {
    await previous;
    await action(item);
  }, Promise.resolve());

const formPost = (path: string, fields: Record<string, string>): Request =>
  new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': FORM_CONTENT_TYPE },
    body: new URLSearchParams(fields).toString(),
  });

const jsonPost = (path: string, body: unknown): Request =>
  new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('OAuth', () => {
  let store: StateManager;
  let oauth: OAuth;
  let config: Config;

  const send = async (request: Request): Promise<Response> => {
    const response = await oauth.handle(request, { clientIp: CLIENT_IP });
    if (response === null) throw new Error(`percorso non gestito: ${request.url}`);
    return response;
  };

  const register = async (extra: Record<string, unknown> = {}): Promise<string> => {
    const response = await send(jsonPost('/register', { redirect_uris: [REDIRECT_URI], client_name: 'Claude di prova', ...extra }));
    expect(response.status).toBe(201);
    return stringField(await jsonOf(response), 'client_id');
  };

  const authorizeQuery = (clientId: string, challenge: string, extra: Record<string, string> = {}): string =>
    `/authorize?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: STATE_VALUE,
      ...extra,
    }).toString()}`;

  /** Risposta dell'utente alla pagina di consenso: `allow` o `deny`. */
  const decide = (consent: string, decision: string): Promise<Response> =>
    send(formPost('/authorize/consent', { consent, decision }));

  /** Simula l'approvazione: apre /authorize (login riuscito), legge il consenso e risponde allow. */
  const approve = async (clientId: string, challenge: string): Promise<string> => {
    const page = await send(new Request(`${BASE}${authorizeQuery(clientId, challenge)}`));
    expect(page.status).toBe(200);
    const response = await decide(consentTokenOf(await page.text()), 'allow');
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.searchParams.get('state')).toBe(STATE_VALUE);
    const code = location.searchParams.get('code');
    if (code === null) throw new Error('codice assente nel redirect');
    return code;
  };

  const exchangeCode = (clientId: string, code: string, verifier: string): Promise<Response> =>
    send(
      formPost('/token', {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
      }),
    );

  const refresh = (clientId: string, refreshToken: string): Promise<Response> =>
    send(formPost('/token', { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }));

  beforeEach(async () => {
    config = createConfig();
    store = await createStateManager({
      store: createMemoryStore(),
      secretKey: new Uint8Array(SECRET_KEY_BYTES).fill(SECRET_KEY_FILL),
    });
    oauth = createOAuth({ config, store, oidc: createInstantOidc() });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('metadati', () => {
    it('serve la risorsa protetta anche dall\'alias /mcp (RFC 9728)', async () => {
      await inSequence(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], async (path) => {
        const response = await send(new Request(`${BASE}${path}`));
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(await jsonOf(response)).toEqual({
          resource: RESOURCE,
          authorization_servers: [BASE],
          bearer_methods_supported: ['header'],
          scopes_supported: [SCOPE_READ],
          resource_name: 'WeBeep',
        });
      });
    });

    it('descrive l\'authorization server (RFC 8414)', async () => {
      const body = await jsonOf(await send(new Request(`${BASE}/.well-known/oauth-authorization-server`)));
      expect(body).toEqual({
        issuer: BASE,
        authorization_endpoint: `${BASE}/authorize`,
        token_endpoint: `${BASE}/token`,
        registration_endpoint: `${BASE}/register`,
        revocation_endpoint: `${BASE}/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [SCOPE_READ],
        authorization_response_iss_parameter_supported: true,
        client_id_metadata_document_supported: true,
        revocation_endpoint_auth_methods_supported: ['none'],
      });
    });

    it('risponde 405 al metodo sbagliato e null ai percorsi non suoi', async () => {
      const wrongMethod = await send(new Request(`${BASE}/token`, { method: 'GET' }));
      expect(wrongMethod.status).toBe(METHOD_NOT_ALLOWED);
      expect(wrongMethod.headers.get('Allow')).toBe('POST');
      expect(await oauth.handle(new Request(`${BASE}/healthz`), { clientIp: CLIENT_IP })).toBeNull();
    });
  });

  describe('registrazione', () => {
    it('registra un client pubblico e restituisce i metadati', async () => {
      const response = await send(jsonPost('/register', { redirect_uris: [REDIRECT_URI], client_name: 'Claude' }));
      expect(response.status).toBe(201);
      const body = await jsonOf(response);
      expect(stringField(body, 'client_id').length).toBeGreaterThan(0);
      expect(body.token_endpoint_auth_method).toBe('none');
      expect(body.redirect_uris).toEqual([REDIRECT_URI]);
      expect(body).not.toHaveProperty('client_secret');
    });

    it('accetta https e http su localhost o 127.0.0.1, rifiuta gli altri', async () => {
      const accepted = ['https://app.example.org/cb', 'http://127.0.0.1:9000/cb', 'http://localhost/cb'];
      await inSequence(accepted, async (redirect) => {
        const response = await send(jsonPost('/register', { redirect_uris: [redirect] }));
        expect(response.status).toBe(201);
      });
      const rejected = ['http://app.example.org/cb', 'https://app.example.org/cb#frammento', 'javascript:alert(1)', '/relativo'];
      await inSequence(rejected, async (redirect) => {
        const response = await send(jsonPost('/register', { redirect_uris: [redirect] }));
        expect(response.status).toBe(400);
        expect((await jsonOf(response)).error).toBe('invalid_redirect_uri');
      });
    });

    it('rifiuta metadati non validi con invalid_client_metadata', async () => {
      const bodies: unknown[] = [
        'non json',
        {},
        { redirect_uris: [] },
        { redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: 'client_secret_basic' },
        { redirect_uris: [REDIRECT_URI], grant_types: ['implicit'] },
      ];
      await inSequence(bodies, async (body) => {
        const response = await send(jsonPost('/register', body));
        expect(response.status).toBe(400);
        expect((await jsonOf(response)).error).toBe('invalid_client_metadata');
      });
    });

    it('mantiene al massimo 50 client eliminando i più vecchi senza refresh token', async () => {
      const firstClient = await register();
      const pkce = pkcePair();
      await inSequence(Array.from({ length: REGISTRATION_LIMIT - 1 }, (_, index) => index), async () => {
        await register();
      });
      const state = await store.read();
      expect(state.clients).toHaveLength(REGISTRATION_LIMIT);

      await register();
      const after = await store.read();
      expect(after.clients).toHaveLength(REGISTRATION_LIMIT);
      expect(after.clients.some((client) => client.clientId === firstClient)).toBe(false);

      const response = await send(new Request(`${BASE}${authorizeQuery(firstClient, pkce.challenge)}`));
      expect(response.status).toBe(400);
    });

    it('al tetto escono prima i client senza refresh token validi, e il refresh token resta valido', async () => {
      const kept = await register();
      const pkce = pkcePair();
      const keptTokens = await jsonOf(await exchangeCode(kept, await approve(kept, pkce.challenge), pkce.verifier));
      const idle = await register();
      await inSequence(Array.from({ length: REGISTRATION_LIMIT - 2 }, (_, index) => index), async () => {
        await register();
      });
      expect((await store.read()).clients).toHaveLength(REGISTRATION_LIMIT);

      await register();
      const ids = (await store.read()).clients.map((client) => client.clientId);
      expect(ids).toContain(kept);
      expect(ids).not.toContain(idle);
      expect((await jsonOf(await refresh(kept, stringField(keptTokens, 'refresh_token')))).error).toBeUndefined();
    });

    it('accetta http su [::1] in registrazione e in autorizzazione (D3)', async () => {
      const response = await send(jsonPost('/register', { redirect_uris: ['http://[::1]:3333/callback'] }));
      expect(response.status).toBe(201);
      const clientId = stringField(await jsonOf(response), 'client_id');
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { redirect_uri: 'http://[::1]:4444/callback' })}`));
      expect(page.status).toBe(200);
    });

    it('rifiuta in registrazione uno schema non ammesso anche su localhost', async () => {
      const rejected = await send(jsonPost('/register', { redirect_uris: ['ftp://localhost/cb'] }));
      expect(rejected.status).toBe(400);
    });
  });

  describe('scadenza dei client inattivi (docs/SERVER.md §5.2)', () => {
    /** Orologio finto: solo `Date`, così le promesse e la crittografia restano reali. */
    const setDay = (day: number): void => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(FIXED_NOW + day * DAY_MS);
    };
    const clientIds = async (): Promise<string[]> => (await store.read()).clients.map((client) => client.clientId);

    it('elimina un client più vecchio di 45 giorni senza refresh token validi', async () => {
      setDay(0);
      const idle = await register();
      setDay(IDLE_CLIENT_TTL_DAYS + 1);
      const fresh = await register();
      const ids = await clientIds();
      expect(ids).not.toContain(idle);
      expect(ids).toEqual([fresh]);
    });

    it('mantiene un client vecchio che ha un refresh token valido, e il token resta utilizzabile', async () => {
      setDay(0);
      const active = await register();
      const pkce = pkcePair();
      const issued = await jsonOf(await exchangeCode(active, await approve(active, pkce.challenge), pkce.verifier));
      // L'uso a 20 giorni ruota il refresh token: il nuovo scade al giorno 50, oltre la soglia di 45.
      setDay(ROTATION_DAY);
      const rotated = await jsonOf(await refresh(active, stringField(issued, 'refresh_token')));
      setDay(IDLE_CLIENT_TTL_DAYS + 1);
      await register();
      expect(await clientIds()).toContain(active);
      expect((await jsonOf(await refresh(active, stringField(rotated, 'refresh_token')))).error).toBeUndefined();
    });

    it('mantiene un client recente anche senza token', async () => {
      setDay(0);
      const recent = await register();
      setDay(IDLE_CLIENT_TTL_DAYS - 1);
      await register();
      expect(await clientIds()).toContain(recent);
    });

    it('rimuove i refresh token scaduti alla registrazione e all\'emissione di token', async () => {
      setDay(0);
      const first = await register();
      const pkce = pkcePair();
      const firstTokens = await jsonOf(await exchangeCode(first, await approve(first, pkce.challenge), pkce.verifier));
      // Oltre i 30 giorni il refresh token di `first` è scaduto, ma il client è ancora recente (31 < 45).
      setDay(PAST_REFRESH_EXPIRY_DAY);
      await register();
      expect((await store.read()).refreshTokens).toHaveLength(0);
      expect(await clientIds()).toContain(first);
      expect((await jsonOf(await refresh(first, stringField(firstTokens, 'refresh_token')))).error).toBe('invalid_grant');

      // Stesso effetto quando un altro client riceve un token: la pulizia gira anche lì.
      const second = await register();
      const secondPkce = pkcePair();
      const secondTokens = await jsonOf(await exchangeCode(second, await approve(second, secondPkce.challenge), secondPkce.verifier));
      const refreshTokens = (await store.read()).refreshTokens;
      expect(refreshTokens.map((record) => record.clientId)).toEqual([second]);
      expect((await jsonOf(await refresh(second, stringField(secondTokens, 'refresh_token')))).error).toBeUndefined();
    });
  });

  describe('autorizzazione e consenso', () => {
    it('authorize valido: avvia il login Authentik con purpose claude-authorize e i parametri validati', async () => {
      const calls: LoginCall[] = [];
      oauth = createOAuth({ config, store, oidc: createRedirectingOidc(calls) });
      const clientId = await register({ client_name: 'Claude di prova' });
      const pkce = pkcePair();

      const response = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toBe(AUTHENTIK_AUTHORIZE_URL);
      expect(calls).toEqual([
        {
          purpose: 'claude-authorize',
          payload: {
            clientId,
            redirectUri: REDIRECT_URI,
            codeChallenge: pkce.challenge,
            state: STATE_VALUE,
            resource: undefined,
            clientName: 'Claude di prova',
          },
        },
      ]);
    });

    it('la continuazione mostra il consenso con escaping di client, host e utente', async () => {
      const malicious = '<script>alert("x")</script> & \'quote\'';
      oauth = createOAuth({
        config,
        store,
        oidc: createInstantOidc({ sub: 'utente-1', name: '<b>Mario</b>' }),
      });
      const clientId = await register({ client_name: malicious });
      const pkce = pkcePair();

      const response = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<b>Mario');
      expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quote&#39;');
      expect(html).toContain('&lt;b&gt;Mario&lt;/b&gt;');
      expect(html).toContain('action="/authorize/consent"');
      expect(html).toContain('name="decision" value="allow">autorizza');
      expect(html).toContain('name="decision" value="deny">annulla');
      expect(html).not.toContain('password');
      expect(response.headers.get('Content-Security-Policy')).toBe(CSP_CONSENT);
      expect(response.headers.get('Content-Security-Policy')).not.toContain('form-action');
      expect(response.headers.get('X-Frame-Options')).toBe('DENY');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('senza nome del client usa il testo di ripiego in italiano', async () => {
      const clientId = await register({ client_name: undefined });
      const pkce = pkcePair();
      const html = await (await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`))).text();
      expect(html).toContain("un&#39;app senza nome");
      expect(html).toContain('localhost:3333');
    });

    it('autorizza: codice di 60 secondi, poi token e refresh con rotazione', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const code = await approve(clientId, pkce.challenge);

      const tokens = await exchangeCode(clientId, code, pkce.verifier);
      expect(tokens.status).toBe(200);
      expect(tokens.headers.get('Cache-Control')).toBe('no-store');
      expect(tokens.headers.get('Pragma')).toBe('no-cache');
      const issued = await jsonOf(tokens);
      expect(issued.token_type).toBe('Bearer');
      expect(issued.expires_in).toBe(ACCESS_TOKEN_TTL_MS / 1000);
      const accessToken = stringField(issued, 'access_token');
      const refreshToken = stringField(issued, 'refresh_token');
      expect(await oauth.verifyAccessToken(`Bearer ${accessToken}`)).toBe(true);
      expect(await oauth.verifyAccessToken(`bearer ${accessToken}`)).toBe(true);
      expect(await oauth.verifyAccessToken('Bearer token-inventato')).toBe(false);
      expect(await oauth.verifyAccessToken(null)).toBe(false);

      const rotated = await refresh(clientId, refreshToken);
      expect(rotated.status).toBe(200);
      const next = await jsonOf(rotated);
      const nextRefresh = stringField(next, 'refresh_token');
      expect(nextRefresh).not.toBe(refreshToken);
      expect(await oauth.verifyAccessToken(`Bearer ${stringField(next, 'access_token')}`)).toBe(true);

      const reused = await refresh(clientId, refreshToken);
      expect(reused.status).toBe(400);
      expect((await jsonOf(reused)).error).toBe('invalid_grant');

      const again = await refresh(clientId, nextRefresh);
      expect(again.status).toBe(200);

      const revoke = await send(formPost('/revoke', { token: stringField(await jsonOf(again), 'refresh_token') }));
      expect(revoke.status).toBe(200);
      expect(await revoke.text()).toBe('');
    });

    it('annulla: redirect con error=access_denied e state, senza codice', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      const response = await decide(consentTokenOf(await page.text()), 'deny');
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get('Location') ?? '');
      expect(location.origin + location.pathname).toBe(REDIRECT_URI);
      expect(location.searchParams.get('error')).toBe('access_denied');
      expect(location.searchParams.get('error_description')).not.toBe('');
      expect(location.searchParams.get('state')).toBe(STATE_VALUE);
      expect(location.searchParams.has('code')).toBe(false);
    });

    it('token di consenso riusato: pagina 400, nessun secondo codice', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      const token = consentTokenOf(await page.text());
      expect((await decide(token, 'allow')).status).toBe(302);

      const reused = await decide(token, 'allow');
      expect(reused.status).toBe(400);
      expect(reused.headers.get('Location')).toBeNull();
      expect(await reused.text()).toContain(CONSENT_EXPIRED_MESSAGE);
    });

    it('token di consenso scaduto dopo 5 minuti: pagina 400, nessun codice', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const clientId = await register();
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      const token = consentTokenOf(await page.text());
      vi.setSystemTime(Date.now() + CONSENT_TTL_MS + 1);

      const expired = await decide(token, 'allow');
      expect(expired.status).toBe(400);
      expect(expired.headers.get('Location')).toBeNull();
      expect(await expired.text()).toContain(CONSENT_EXPIRED_MESSAGE);
    });

    it('token mancante o decisione non valida: pagina 400, e il token si consuma comunque', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const missing = await send(formPost('/authorize/consent', { decision: 'allow' }));
      expect(missing.status).toBe(400);
      expect(missing.headers.get('Location')).toBeNull();
      const missingHtml = await missing.text();
      expect(missingHtml).toContain(CONSENT_EXPIRED_MESSAGE);
      expect(missingHtml).not.toContain('Claude');

      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      const token = consentTokenOf(await page.text());
      const invalid = await decide(token, 'forse');
      expect(invalid.status).toBe(400);
      expect(invalid.headers.get('Location')).toBeNull();
      const invalidHtml = await invalid.text();
      expect(invalidHtml).toContain(INVALID_DECISION_MESSAGE);
      expect(invalidHtml).not.toContain('Claude');

      const afterInvalid = await decide(token, 'allow');
      expect(afterInvalid.status).toBe(400);
      expect(afterInvalid.headers.get('Location')).toBeNull();
    });

    it('il consenso accetta solo POST su /authorize/consent e solo GET su /authorize', async () => {
      const consentGet = await send(new Request(`${BASE}/authorize/consent`));
      expect(consentGet.status).toBe(METHOD_NOT_ALLOWED);
      expect(consentGet.headers.get('Allow')).toBe('POST');
      const authorizePost = await send(formPost('/authorize', {}));
      expect(authorizePost.status).toBe(METHOD_NOT_ALLOWED);
      expect(authorizePost.headers.get('Allow')).toBe('GET');
    });
  });

  describe('sicurezza', () => {
    it('salva nello stato solo l\'hash del refresh token', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const tokens = await jsonOf(await exchangeCode(clientId, await approve(clientId, pkce.challenge), pkce.verifier));
      const refreshToken = stringField(tokens, 'refresh_token');
      const state = await store.read();
      const expectedHash = createHash('sha256').update(refreshToken).digest('hex');
      expect(state.refreshTokens.map((record) => record.hash)).toEqual([expectedHash]);
      expect(JSON.stringify(state)).not.toContain(refreshToken);
    });

    it('rifiuta un code_verifier errato e brucia comunque il codice', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const code = await approve(clientId, pkce.challenge);

      const wrong = await exchangeCode(clientId, code, pkcePair().verifier);
      expect(wrong.status).toBe(400);
      expect((await jsonOf(wrong)).error).toBe('invalid_grant');

      const retry = await exchangeCode(clientId, code, pkce.verifier);
      expect(retry.status).toBe(400);
      expect((await jsonOf(retry)).error).toBe('invalid_grant');
    });

    it('un codice usato due volte non vale una seconda volta', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const code = await approve(clientId, pkce.challenge);
      expect((await exchangeCode(clientId, code, pkce.verifier)).status).toBe(200);
      const reused = await exchangeCode(clientId, code, pkce.verifier);
      expect(reused.status).toBe(400);
      expect((await jsonOf(reused)).error).toBe('invalid_grant');
    });

    it('il codice scade dopo 60 secondi', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const clientId = await register();
      const pkce = pkcePair();
      const code = await approve(clientId, pkce.challenge);
      vi.setSystemTime(Date.now() + CODE_TTL_MS + 1);
      const expired = await exchangeCode(clientId, code, pkce.verifier);
      expect(expired.status).toBe(400);
      expect((await jsonOf(expired)).error).toBe('invalid_grant');
    });

    it('rifiuta un redirect_uri non registrato senza reindirizzare', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const response = await send(
        new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { redirect_uri: 'https://evil.example/cb' })}`),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get('Location')).toBeNull();
      expect(response.headers.get('Content-Type')).toContain('text/html');
    });

    it('rifiuta un client sconosciuto con pagina di errore, senza redirect', async () => {
      const pkce = pkcePair();
      const response = await send(new Request(`${BASE}${authorizeQuery('client-inesistente', pkce.challenge)}`));
      expect(response.status).toBe(400);
      expect(response.headers.get('Location')).toBeNull();
    });

    it('con client valido ma PKCE mancante reindirizza con invalid_request e state', async () => {
      const clientId = await register();
      const response = await send(
        new Request(`${BASE}/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT_URI, response_type: 'code', state: 'abc' })}`),
      );
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get('Location') ?? '');
      expect(location.searchParams.get('error')).toBe('invalid_request');
      expect(location.searchParams.get('state')).toBe('abc');
    });

    it('response_type diverso da code: unsupported_response_type', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const response = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { response_type: 'token' })}`));
      expect(new URL(response.headers.get('Location') ?? '').searchParams.get('error')).toBe('unsupported_response_type');
    });

    it('resource diverso da quello del server: invalid_target', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const response = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { resource: 'https://altro.example/mcp' })}`));
      expect(new URL(response.headers.get('Location') ?? '').searchParams.get('error')).toBe('invalid_target');
    });

    it('revokeAll invalida access token e refresh token', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const tokens = await jsonOf(await exchangeCode(clientId, await approve(clientId, pkce.challenge), pkce.verifier));
      const accessToken = stringField(tokens, 'access_token');
      const refreshToken = stringField(tokens, 'refresh_token');
      expect(await oauth.verifyAccessToken(`Bearer ${accessToken}`)).toBe(true);

      await oauth.revokeAll();
      expect(await oauth.verifyAccessToken(`Bearer ${accessToken}`)).toBe(false);
      expect((await jsonOf(await refresh(clientId, refreshToken))).error).toBe('invalid_grant');
    });

    it('revoca di un token inesistente risponde 200 e non scrive nulla', async () => {
      const response = await send(formPost('/revoke', { token: 'non-esiste' }));
      expect(response.status).toBe(200);
      const missing = await send(formPost('/revoke', {}));
      expect(missing.status).toBe(400);
      expect((await jsonOf(missing)).error).toBe('invalid_request');
    });

    it('grant sconosciuto e client sconosciuto nel token endpoint', async () => {
      const unsupported = await send(formPost('/token', { grant_type: 'password', client_id: 'x' }));
      expect(unsupported.status).toBe(400);
      expect((await jsonOf(unsupported)).error).toBe('unsupported_grant_type');

      const unknown = await send(formPost('/token', { grant_type: 'refresh_token', refresh_token: 'x', client_id: 'sconosciuto' }));
      expect(unknown.status).toBe(401);
      expect((await jsonOf(unknown)).error).toBe('invalid_client');
    });
  });

  describe('redirect loopback, iss, scope e resource (D3-D6)', () => {
    it('loopback: porta diversa accettata, host o percorso diversi rifiutati senza redirect', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const otherPort = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { redirect_uri: LOOPBACK_OTHER_PORT_URI })}`));
      expect(otherPort.status).toBe(200);
      const otherHost = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { redirect_uri: 'http://127.0.0.1:3333/callback' })}`));
      expect(otherHost.status).toBe(400);
      expect(otherHost.headers.get('Location')).toBeNull();
      const otherPath = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { redirect_uri: 'http://localhost:3333/altro' })}`));
      expect(otherPath.status).toBe(400);
    });

    it('loopback con porta diversa: il codice torna su quella porta e il token la vuole uguale', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { redirect_uri: LOOPBACK_OTHER_PORT_URI })}`));
      const response = await decide(consentTokenOf(await page.text()), 'allow');
      const location = new URL(response.headers.get('Location') ?? '');
      expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_OTHER_PORT_URI);
      const code = location.searchParams.get('code') ?? '';

      const right = await send(formPost('/token', { grant_type: 'authorization_code', code, redirect_uri: LOOPBACK_OTHER_PORT_URI, client_id: clientId, code_verifier: pkce.verifier }));
      expect(right.status).toBe(200);
    });

    it('iss = URL pubblico su ogni redirect di /authorize e /authorize/consent', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const badResponseType = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { response_type: 'token' })}`));
      const rejected = new URL(badResponseType.headers.get('Location') ?? '');
      expect(rejected.searchParams.get('iss')).toBe(BASE);
      expect(rejected.searchParams.get('state')).toBe(STATE_VALUE);

      const allowedPage = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      const allowed = new URL((await decide(consentTokenOf(await allowedPage.text()), 'allow')).headers.get('Location') ?? '');
      expect(allowed.searchParams.get('iss')).toBe(BASE);
      expect(allowed.searchParams.get('code')).not.toBeNull();

      const deniedPage = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge)}`));
      const denied = new URL((await decide(consentTokenOf(await deniedPage.text()), 'deny')).headers.get('Location') ?? '');
      expect(denied.searchParams.get('error')).toBe('access_denied');
      expect(denied.searchParams.get('iss')).toBe(BASE);
    });

    it('scope: valori sconosciuti ignorati in /authorize, token con scope webeep:read', async () => {
      const clientId = await register({ scope: 'webeep:read tutto' });
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(clientId, pkce.challenge, { scope: 'webeep:read altro' })}`));
      expect(page.status).toBe(200);
      const code = await approve(clientId, pkce.challenge);
      const tokens = await jsonOf(await exchangeCode(clientId, code, pkce.verifier));
      expect(tokens.scope).toBe(SCOPE_READ);
      expect((await jsonOf(await refresh(clientId, stringField(tokens, 'refresh_token')))).scope).toBe(SCOPE_READ);
    });

    it('resource in /token: diverso da questo server è invalid_target, uguale o assente va bene', async () => {
      const clientId = await register();
      const pkce = pkcePair();
      const code = await approve(clientId, pkce.challenge);
      const wrong = await send(formPost('/token', { grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: pkce.verifier, resource: 'https://altro.example/mcp' }));
      expect(wrong.status).toBe(400);
      expect((await jsonOf(wrong)).error).toBe('invalid_target');

      const right = await send(formPost('/token', { grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: pkce.verifier, resource: RESOURCE }));
      expect(right.status).toBe(200);
    });
  });

  describe('Client ID Metadata Document (D7)', () => {
    const CLIENT_URL = 'https://claude.example.org/oauth/client.json';
    const CLIENT_HOST = 'claude.example.org';
    const CLIENT_NAME = 'App di prova CIMD';
    const CLIENT_URL_FAILING = 'https://client-che-fallisce.example.org/client.json';
    let fetchedUrls: string[];
    let replies: Map<string, () => Response>;

    const documentFor = (url: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      client_id: url,
      client_name: CLIENT_NAME,
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
      ...extra,
    });

    const serveDocument = (url: string, document: unknown): void => {
      replies.set(url, () => new Response(JSON.stringify(document), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    };

    beforeEach(() => {
      fetchedUrls = [];
      replies = new Map();
      oauth = createOAuth({
        config,
        store,
        oidc: createInstantOidc(),
        fetch: async (url) => {
          fetchedUrls.push(url);
          const reply = replies.get(url);
          return reply === undefined ? new Response('non trovato', { status: 404 }) : reply();
        },
      });
    });

    it('autorizza un client CIMD: nome e host verificato nel consenso, nessun salvataggio su disco', async () => {
      serveDocument(CLIENT_URL, documentFor(CLIENT_URL));
      const pkce = pkcePair();
      const page = await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge)}`));
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain(CLIENT_NAME);
      expect(html).toContain(`identità verificata da ${CLIENT_HOST}`);

      const code = await approve(CLIENT_URL, pkce.challenge);
      const tokens = await jsonOf(await exchangeCode(CLIENT_URL, code, pkce.verifier));
      expect(tokens.scope).toBe(SCOPE_READ);
      const refreshed = await refresh(CLIENT_URL, stringField(tokens, 'refresh_token'));
      expect(refreshed.status).toBe(200);
      expect((await store.read()).clients.some((client) => client.clientId === CLIENT_URL)).toBe(false);
      expect(fetchedUrls).toEqual([CLIENT_URL]);
    });

    it('il client_id nel documento deve coincidere con l\'URL: pagina 400', async () => {
      serveDocument(CLIENT_URL, documentFor('https://altro.example.org/client.json'));
      const pkce = pkcePair();
      const response = await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge)}`));
      expect(response.status).toBe(400);
      expect(response.headers.get('Location')).toBeNull();
    });

    it('redirect del documento non ammesso o redirect richiesto assente dal documento: pagina 400', async () => {
      serveDocument(CLIENT_URL, documentFor(CLIENT_URL, { redirect_uris: ['http://app.example.org/cb'] }));
      const pkce = pkcePair();
      const badDocument = await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge)}`));
      expect(badDocument.status).toBe(400);

      serveDocument(CLIENT_URL, documentFor(CLIENT_URL));
      const notListed = await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge, { redirect_uri: 'https://evil.example/cb' })}`));
      expect(notListed.status).toBe(400);
      expect(notListed.headers.get('Location')).toBeNull();
    });

    it('URL con IP letterale, localhost, nomi riservati o forma non ammessa: rifiutato senza recupero', async () => {
      const invalidUrls = [
        'https://203.0.113.7/client.json',
        'https://[::1]/client.json',
        'https://localhost/client.json',
        'https://app.localhost/client.json',
        'https://intranet.internal/client.json',
        'https://app.example.org/',
        'https://utente:password@app.example.org/client.json',
        'https://app.example.org/client.json#frammento',
        'http://app.example.org/client.json',
      ];
      const statuses: number[] = [];
      await inSequence(invalidUrls, async (url) => {
        const pkce = pkcePair();
        statuses.push((await send(new Request(`${BASE}${authorizeQuery(url, pkce.challenge)}`))).status);
      });
      expect(statuses).toEqual(invalidUrls.map(() => 400));
      expect(fetchedUrls).toEqual([]);
    });

    it('il documento è in cache per 10 minuti, poi viene riletto', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      serveDocument(CLIENT_URL, documentFor(CLIENT_URL));
      const pkce = pkcePair();
      await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge)}`));
      await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge)}`));
      expect(fetchedUrls).toHaveLength(1);

      vi.advanceTimersByTime(CLIENT_METADATA_CACHE_TTL_MS + 1);
      await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL, pkce.challenge)}`));
      expect(fetchedUrls).toHaveLength(2);
    });

    it('oltre 10 recuperi al minuto per IP: pagina 429', async () => {
      const urls = Array.from({ length: CLIENT_METADATA_FETCHES_PER_MINUTE + 1 }, (_, index) => `https://client${index}.example.org/c.json`);
      const statuses: number[] = [];
      await inSequence(urls, async (url) => {
        const pkce = pkcePair();
        statuses.push((await send(new Request(`${BASE}${authorizeQuery(url, pkce.challenge)}`))).status);
      });
      expect(statuses).toEqual([...urls.slice(0, CLIENT_METADATA_FETCHES_PER_MINUTE).map(() => 400), 429]);
    });

    it('documento irraggiungibile, troppo grande, con errore HTTP, redirect o JSON non valido: pagina 400', async () => {
      const bodies: readonly (() => Response)[] = [
        () => new Response('x'.repeat(CLIENT_METADATA_MAX_BYTES + 1), { status: 200 }),
        () => new Response('{}', { status: 200, headers: { 'content-length': String(CLIENT_METADATA_MAX_BYTES + 1) } }),
        () => new Response('{}', { status: 500 }),
        () => new Response('non json', { status: 200 }),
        () => {
          throw new TypeError('redirect rifiutato');
        },
      ];
      const statuses: number[] = [];
      await inSequence(bodies, async (reply) => {
        replies.set(CLIENT_URL_FAILING, reply);
        const pkce = pkcePair();
        statuses.push((await send(new Request(`${BASE}${authorizeQuery(CLIENT_URL_FAILING, pkce.challenge)}`))).status);
        fetchedUrls.length = 0;
      });
      expect(statuses).toEqual(bodies.map(() => 400));
    });
  });


  it('/register accetta solo POST', async () => {
    const response = await send(new Request(`${BASE}/register`, { method: 'GET' }));
    expect(response.status).toBe(METHOD_NOT_ALLOWED);
    expect(response.headers.get('Allow')).toBe('POST');
  });
});
