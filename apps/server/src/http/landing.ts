/*
 * Pagina di collegamento `GET /` (contratto v3 D10): spiega agli agenti come collegare WeBeep.
 * Pubblica, senza dati dell'utente e senza script. L'unico dato dinamico è l'URL pubblico del
 * server, che passa sempre da `escapeHtml`.
 */
import { badgeHtml, CSP_BASE, CSP_FRAMING, documentHtml, documentResponse, escapeHtml } from './page.js';

const LANDING_TITLE = 'WeBeep per i tuoi agenti';
const CONNECTOR_PATH = '/mcp';
const READ_ONLY_BADGE = 'sola lettura';
const CLAUDE_CODE_LOGIN_COMMAND = '/mcp';
const GEMINI_SERVER_NAME = 'webeep';
const CODEX_SERVER_NAME = 'webeep';
const CONNECTOR_SCOPE = 'webeep:read';

/** CSP di D10: nessun form, nessuno script, CSS inline. */
const LANDING_CSP = `${CSP_BASE}; ${CSP_FRAMING}; form-action 'none'`;

const codeBlock = (text: string): string => `<pre class="code">${escapeHtml(text)}</pre>`;

const section = (title: string, body: string): string =>
  `<section class="section">\n<h2>${escapeHtml(title)}</h2>\n${body}\n</section>`;

const landingContent = (connectorUrl: string): string => {
  const steps = [
    "aggiungi l'indirizzo al tuo agente",
    'accedi con Authentik',
    "autorizza l'accesso nella pagina di consenso",
  ];
  const geminiSettings = `{ "mcpServers": { "${GEMINI_SERVER_NAME}": { "httpUrl": "${connectorUrl}" } } }`;

  return [
    badgeHtml('info', READ_ONLY_BADGE),
    `<h1>${escapeHtml(LANDING_TITLE)}</h1>`,
    '<p class="muted">collega un agente AI a WeBeep: potrà leggere corsi, materiali, scadenze e notifiche, senza modificare nulla sul sito.</p>',
    section(
      'indirizzo del connettore',
      [
        '<p class="small muted">copia questo indirizzo nel tuo agente.</p>',
        `<pre class="code code--select">${escapeHtml(connectorUrl)}</pre>`,
      ].join('\n'),
    ),
    section(
      'come funziona',
      `<ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`,
    ),
    section(
      'Claude (web e desktop)',
      '<p>impostazioni → connettori → aggiungi connettore personalizzato, poi incolla l\'indirizzo del connettore.</p>',
    ),
    section(
      'Claude Code',
      [
        '<p>esegui nel terminale:</p>',
        codeBlock(`claude mcp add --transport http webeep ${connectorUrl}`),
        `<p>poi, dentro Claude Code, digita <code>${CLAUDE_CODE_LOGIN_COMMAND}</code> per accedere.</p>`,
      ].join('\n'),
    ),
    section(
      'Gemini CLI',
      [
        '<p>in <code>~/.gemini/settings.json</code>:</p>',
        codeBlock(geminiSettings),
        `<p>poi esegui <code>/mcp auth ${GEMINI_SERVER_NAME}</code>.</p>`,
      ].join('\n'),
    ),
    section(
      'Codex CLI',
      [
        codeBlock(`codex mcp add ${CODEX_SERVER_NAME} --url ${connectorUrl}`),
        `<p>poi esegui <code>codex mcp login ${CODEX_SERVER_NAME}</code>.</p>`,
      ].join('\n'),
    ),
    section(
      'altri client',
      `<p>usa l'indirizzo del connettore con OAuth 2.1 e PKCE. Sono supportate la registrazione dinamica e i Client ID Metadata Document; scope <code>${CONNECTOR_SCOPE}</code>.</p>`,
    ),
    '<p class="small muted">questa pagina non contiene dati personali.</p>',
  ].join('\n');
};

/** Landing `GET /`: 200, HTML con CSS inline e nessuno script. `publicUrl` è senza slash finale. */
export const landingPageResponse = (publicUrl: string): Response =>
  documentResponse(
    200,
    documentHtml({ title: LANDING_TITLE, content: landingContent(`${publicUrl}${CONNECTOR_PATH}`), wide: true }),
    LANDING_CSP,
  );
