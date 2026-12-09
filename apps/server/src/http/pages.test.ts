import { describe, expect, it } from 'vitest';
import { consentPageResponse, errorPageResponse, escapeHtml, type ConsentPage } from '../oauth/html.js';
import { htmlPage } from '../oidc/html.js';
import { landingPageResponse } from './landing.js';

const PUBLIC_URL = 'https://webeep.example.test';
const CONNECTOR_URL = `${PUBLIC_URL}/mcp`;
const REDIRECT_ORIGIN = 'http://localhost:3333';
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const CONSENT_TOKEN = 'token-di-prova';
const USER_LABEL = 'Mario Rossi';
const VERIFIED_HOST = 'client.example.test';
const DANGEROUS_NAME = '<img src=x onerror="alert(1)">';
const CSP_HEADER = 'Content-Security-Policy';
const SCRIPT_TAG = '<script';
const CSP_LANDING = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const CSP_ERROR = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";
const CSP_CONSENT_FORM_ACTION = `form-action 'self' ${REDIRECT_ORIGIN}`;

const consentPage = (overrides: Partial<ConsentPage> = {}): ConsentPage => ({
  clientName: 'Claude Code',
  redirectHost: 'localhost:3333',
  redirectOrigin: REDIRECT_ORIGIN,
  isLoopback: true,
  verifiedClientHost: undefined,
  userLabel: USER_LABEL,
  consentToken: CONSENT_TOKEN,
  ...overrides,
});

const bodyOf = async (response: Response): Promise<string> => response.text();

describe('escapeHtml', () => {
  it('escapa i cinque caratteri HTML, con & per primo', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
  });
});

describe('pagina di consenso', () => {
  it('escapa il nome del client dichiarato', async () => {
    const response = consentPageResponse(HTTP_OK, consentPage({ clientName: DANGEROUS_NAME }));
    const html = await bodyOf(response);
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).not.toContain('<img src=x');
  });

  it('mostra "identità verificata da" solo con verifiedClientHost', async () => {
    const unverified = await bodyOf(consentPageResponse(HTTP_OK, consentPage()));
    expect(unverified).not.toContain('identità verificata da');

    const verified = await bodyOf(consentPageResponse(HTTP_OK, consentPage({ verifiedClientHost: VERIFIED_HOST })));
    expect(verified).toContain(`identità verificata da ${VERIFIED_HOST}`);
  });

  it('mostra il tipo di app loopback solo se isLoopback', async () => {
    const loopback = await bodyOf(consentPageResponse(HTTP_OK, consentPage({ isLoopback: true })));
    const remote = await bodyOf(consentPageResponse(HTTP_OK, consentPage({ isLoopback: false })));
    expect(loopback).toContain('app sul tuo computer');
    expect(remote).not.toContain('app sul tuo computer');
  });

  it('ha i pulsanti autorizza e annulla con i valori del form', async () => {
    const html = await bodyOf(consentPageResponse(HTTP_OK, consentPage()));
    expect(html).toContain('name="decision" value="allow"');
    expect(html).toContain('name="decision" value="deny"');
    expect(html).toContain(`name="consent" value="${CONSENT_TOKEN}"`);
  });

  it('imposta CSP con form-action sull origine del redirect e framing bloccato', () => {
    const csp = consentPageResponse(HTTP_OK, consentPage()).headers.get(CSP_HEADER) ?? '';
    expect(csp).toContain(CSP_CONSENT_FORM_ACTION);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("default-src 'none'");
  });

  it('non contiene script', async () => {
    const html = await bodyOf(consentPageResponse(HTTP_OK, consentPage()));
    expect(html.toLowerCase()).not.toContain(SCRIPT_TAG);
  });
});

describe('pagine di errore', () => {
  it('escapa titolo e messaggio della pagina OAuth', async () => {
    const html = await bodyOf(errorPageResponse(HTTP_BAD_REQUEST, '<b>titolo</b>', '"messaggio" & altro'));
    expect(html).toContain('&lt;b&gt;titolo&lt;/b&gt;');
    expect(html).toContain('&quot;messaggio&quot; &amp; altro');
  });

  it('usa la CSP senza form-action', () => {
    expect(errorPageResponse(HTTP_BAD_REQUEST, 'titolo', 'messaggio').headers.get(CSP_HEADER)).toBe(CSP_ERROR);
  });

  it('escapa titolo e messaggio della pagina OIDC', async () => {
    const html = await bodyOf(htmlPage(HTTP_BAD_REQUEST, '<i>titolo</i>', "<u>messaggio</u> 'x'"));
    expect(html).toContain('&lt;i&gt;titolo&lt;/i&gt;');
    expect(html).toContain('&lt;u&gt;messaggio&lt;/u&gt; &#39;x&#39;');
    expect(html).not.toContain('<i>titolo');
  });

  it('pagina OIDC: intestazioni di sicurezza e nessuno script', async () => {
    const response = htmlPage(HTTP_BAD_REQUEST, 'titolo', 'messaggio');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get(CSP_HEADER)).toBe(CSP_ERROR);
    expect((await bodyOf(response)).toLowerCase()).not.toContain(SCRIPT_TAG);
  });
});

describe('landing GET /', () => {
  it("contiene l'URL del connettore", async () => {
    const html = await bodyOf(landingPageResponse(PUBLIC_URL));
    expect(html).toContain(CONNECTOR_URL);
  });

  it('contiene i comandi di Claude Code, Gemini CLI e Codex', async () => {
    const html = await bodyOf(landingPageResponse(PUBLIC_URL));
    expect(html).toContain(`claude mcp add --transport http webeep ${CONNECTOR_URL}`);
    expect(html).toContain('~/.gemini/settings.json');
    expect(html).toContain(`httpUrl&quot;: &quot;${CONNECTOR_URL}`);
    expect(html).toContain(`codex mcp add webeep --url ${CONNECTOR_URL}`);
  });

  it('non contiene script', async () => {
    const html = await bodyOf(landingPageResponse(PUBLIC_URL));
    expect(html.toLowerCase()).not.toContain(SCRIPT_TAG);
  });

  it('usa la CSP di D10 e risponde 200', () => {
    const response = landingPageResponse(PUBLIC_URL);
    expect(response.status).toBe(HTTP_OK);
    expect(response.headers.get(CSP_HEADER)).toBe(CSP_LANDING);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it("escapa l'URL pubblico", async () => {
    const html = await bodyOf(landingPageResponse('https://x.example.test/"><b>'));
    expect(html).not.toContain('<b>');
    expect(html).toContain('&quot;&gt;&lt;b&gt;/mcp');
  });
});
