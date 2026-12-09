/*
 * Pagine HTML di errore del login OIDC (docs/SERVER.md §7 e §10.2). Testo in italiano, nessuno
 * script, aspetto della shell comune in `http/page.ts`. Titolo e messaggio passano da `escapeHtml`
 * anche se oggi arrivano da costanti: la pagina non si fida dei chiamanti.
 */
import { CSP_ERROR, documentHtml, documentResponse, errorContent } from '../http/page.js';

/** Pagina HTML con le intestazioni di sicurezza e `Cache-Control: no-store`. */
export const htmlPage = (status: number, title: string, message: string): Response =>
  documentResponse(status, documentHtml({ title, content: errorContent(title, message) }), CSP_ERROR);
