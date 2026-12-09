/*
 * Pagine HTML di `/authorize` e del consenso (docs/SERVER.md §5.3, contratto v3 D11). Nessuno
 * script, nessun CSS esterno: l'aspetto viene dalla shell comune in `http/page.ts`. Tutto ciò che
 * arriva dal client o da Authentik (nome del client, host, nome dell'utente) passa da `escapeHtml`:
 * sono dati non fidati.
 */
import { CONSENT_PATH } from './constants.js';
import {
  badgeHtml,
  CSP_BASE,
  CSP_ERROR,
  CSP_FRAMING,
  documentHtml,
  documentResponse,
  errorContent,
  escapeHtml,
} from '../http/page.js';

export { escapeHtml } from '../http/page.js';

export type ConsentPage = {
  /** Nome dichiarato in registrazione o nel documento CIMD; undefined se assente. */
  readonly clientName: string | undefined;
  /** Host del redirect_uri, con la porta se presente: è quello che l'utente deve riconoscere. */
  readonly redirectHost: string;
  /** Origine di `redirect_uri`: serve in `form-action`, perché il browser applica la CSP anche al redirect. */
  readonly redirectOrigin: string;
  /** true se redirect_uri è http su localhost, 127.0.0.1 o [::1]: l'app gira sul computer dell'utente. */
  readonly isLoopback: boolean;
  /** Host del client_id se è un Client ID Metadata Document, altrimenti undefined. */
  readonly verifiedClientHost: string | undefined;
  /** Nome dell'utente Authentik, già scelto dal chiamante. */
  readonly userLabel: string;
  /** Token CSRF monouso legato a questa richiesta di consenso. */
  readonly consentToken: string;
};

const UNNAMED_CLIENT = "un'app senza nome";
const LOOPBACK_LINE = 'app sul tuo computer: il ritorno avviene su questo dispositivo.';
const READABLE_ITEMS: readonly string[] = ['corsi e materiali', 'scadenze', 'notifiche', 'file'];
const READ_ONLY_NOTE = 'non potrà modificare nulla su WeBeep: nessuna consegna, nessun post, nessun voto.';

const consentTitle = (page: ConsentPage): string =>
  `autorizza ${page.clientName ?? UNNAMED_CLIENT} ad accedere a WeBeep in sola lettura`;

/** Blocco con il client: nome, host del redirect, tipo di app e identità verificata (CIMD). */
const clientBox = (page: ConsentPage): string => {
  const verified =
    page.verifiedClientHost === undefined
      ? ''
      : `<p class="small muted">identità verificata da ${escapeHtml(page.verifiedClientHost)}</p>`;
  const loopback = page.isLoopback ? `<p class="small muted">${LOOPBACK_LINE}</p>` : '';
  return [
    '<div class="box">',
    `<p class="box-title">${escapeHtml(page.clientName ?? UNNAMED_CLIENT)}</p>`,
    `<p class="small mono">${escapeHtml(page.redirectHost)}</p>`,
    loopback,
    verified,
    '</div>',
  ]
    .filter((line) => line !== '')
    .join('\n');
};

const consentContent = (page: ConsentPage): string =>
  [
    badgeHtml('info', 'sola lettura'),
    `<h1>autorizza ${escapeHtml(page.clientName ?? UNNAMED_CLIENT)}</h1>`,
    '<p class="muted">vuole accedere a WeBeep in sola lettura.</p>',
    clientBox(page),
    `<p>accesso effettuato come ${escapeHtml(page.userLabel)}.</p>`,
    '<p>potrà leggere:</p>',
    `<ul>${READABLE_ITEMS.map((item) => `<li>${item}</li>`).join('')}</ul>`,
    `<p class="small muted">${READ_ONLY_NOTE}</p>`,
    `<form method="post" action="${CONSENT_PATH}" class="actions">`,
    `<input type="hidden" name="consent" value="${escapeHtml(page.consentToken)}">`,
    '<button class="btn btn--outline" type="submit" name="decision" value="deny">annulla</button>',
    '<button class="btn btn--primary" type="submit" name="decision" value="allow">autorizza</button>',
    '</form>',
  ].join('\n');

/**
 * Pagina di consenso (docs/SERVER.md §5.3). `form-action` include l'origine di `redirect_uri`:
 * dopo l'invio del form il browser segue il redirect e applica la CSP anche a quello.
 */
export const consentPageResponse = (status: number, page: ConsentPage): Response =>
  documentResponse(
    status,
    documentHtml({ title: consentTitle(page), content: consentContent(page) }),
    `${CSP_BASE}; form-action 'self' ${page.redirectOrigin}; ${CSP_FRAMING}`,
  );

/** Pagina di errore che non reindirizza: client o redirect_uri non validi, richiesta scaduta. */
export const errorPageResponse = (status: number, title: string, message: string): Response =>
  documentResponse(status, documentHtml({ title, content: errorContent(title, message) }), CSP_ERROR);
