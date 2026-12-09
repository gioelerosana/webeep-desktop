/*
 * Shell comune di tutte le pagine HTML del server (docs/SERVER.md §5.3 e §10, contratto v3 D11):
 * landing, consenso, errori OAuth, errori OIDC e /pair/start. Solo API Web standard, nessuno
 * script, nessuna risorsa esterna: il CSS è inline e riprende i token di
 * packages/ui-kit/src/theme.css (colori, raggi, font) con il tema scuro via prefers-color-scheme.
 */

/** Pagine senza moduli esterni: niente script, niente immagini, solo CSS inline. */
export const CSP_BASE = "default-src 'none'; style-src 'unsafe-inline'";
/** Nessuna pagina del server può essere incorniciata, né cambiare la base dell'URL. */
export const CSP_FRAMING = "frame-ancestors 'none'; base-uri 'none'";
/** CSP delle pagine di errore: non c'è nessun form. */
export const CSP_ERROR = `${CSP_BASE}; ${CSP_FRAMING}`;

const PAGE_CSS = `
:root{
  color-scheme:light dark;
  --background:oklch(0.992 0 0);
  --foreground:oklch(0.274 0.006 286.033);
  --card:#ffffff;
  --primary:oklch(0.488 0.217 264);
  --primary-foreground:#ffffff;
  --ring:oklch(0.488 0.217 264);
  --muted-foreground:oklch(0.552 0.016 285.938);
  --accent:oklch(0.967 0.001 286.375);
  --border:oklch(0.92 0.004 286.32);
  --input:oklch(0.871 0.006 286.286);
  --error-foreground:oklch(0.505 0.213 27.518);
  --info-foreground:oklch(0.488 0.243 264.376);
  --tint:8%;
  --radius-sm:6px;
  --radius-control:0.5rem;
  --radius-lg:0.625rem;
  --radius-xl:14px;
  --font-sans:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;
  --font-mono:ui-monospace,'SF Mono','SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace;
}
@media (prefers-color-scheme:dark){
  :root{
    --background:oklch(0.145 0 0);
    --foreground:oklch(0.97 0 0);
    --card:#111111;
    --primary:oklch(0.571 0.21 264);
    --primary-foreground:#ffffff;
    --ring:oklch(0.571 0.21 264);
    --muted-foreground:#818181;
    --accent:rgba(255,255,255,0.04);
    --border:rgba(255,255,255,0.06);
    --input:rgba(255,255,255,0.08);
    --error-foreground:oklch(0.704 0.191 22.216);
    --info-foreground:oklch(0.707 0.165 254.624);
    --tint:16%;
  }
}
*,*::before,*::after{box-sizing:border-box}
body{
  margin:0;
  min-height:100vh;
  background:var(--background);
  color:var(--foreground);
  font-family:var(--font-sans);
  font-size:14px;
  line-height:20px;
  -webkit-font-smoothing:antialiased;
  overflow-wrap:break-word;
}
.page{
  min-height:100vh;
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  gap:16px;
  padding:32px 16px;
}
.brand{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600}
.logo{width:24px;height:24px;flex:none}
.logo-mark{fill:var(--primary)}
.logo-glyph{fill:none;stroke:var(--primary-foreground);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.card{
  width:100%;
  max-width:28rem;
  background:var(--card);
  border:1px solid var(--border);
  border-radius:var(--radius-lg);
  padding:24px;
}
.card--wide{max-width:44rem}
h1{font-size:18px;line-height:24px;font-weight:600;margin:12px 0 8px}
h2{font-size:14px;line-height:20px;font-weight:600;margin:0 0 8px}
p{margin:0 0 12px}
ul,ol{margin:0 0 12px;padding-left:20px}
li+li{margin-top:4px}
.muted{color:var(--muted-foreground)}
.small{font-size:12px;line-height:16px}
code,.mono{font-family:var(--font-mono);font-size:12px;overflow-wrap:anywhere}
.badge{
  display:inline-flex;
  align-items:center;
  height:20px;
  padding:0 8px;
  border-radius:var(--radius-sm);
  font-size:11px;
  line-height:16px;
  font-weight:500;
  white-space:nowrap;
}
.badge--info{color:var(--info-foreground);background:color-mix(in srgb,var(--info-foreground) var(--tint),transparent)}
.badge--error{color:var(--error-foreground);background:color-mix(in srgb,var(--error-foreground) var(--tint),transparent)}
.box{
  margin:16px 0;
  padding:12px;
  background:var(--accent);
  border:1px solid var(--border);
  border-radius:var(--radius-lg);
}
.box p:last-child{margin-bottom:0}
.box-title{font-weight:600}
.code{
  display:block;
  margin:0 0 12px;
  padding:10px 12px;
  background:var(--accent);
  border:1px solid var(--border);
  border-radius:var(--radius-lg);
  font-family:var(--font-mono);
  font-size:12px;
  line-height:18px;
  white-space:pre-wrap;
  overflow-wrap:anywhere;
}
.code--select{-webkit-user-select:all;user-select:all}
.section{margin-top:20px;padding-top:16px;border-top:1px solid var(--border)}
.actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:20px}
.btn{
  appearance:none;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  min-height:32px;
  min-width:8rem;
  flex:1 1 auto;
  padding:0 12px;
  border:1px solid transparent;
  border-radius:var(--radius-control);
  font:inherit;
  font-weight:500;
  line-height:20px;
  text-align:center;
  cursor:pointer;
  transition:transform 120ms ease,background-color 120ms ease;
}
.btn:active{transform:scale(0.97)}
.btn:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
.btn--primary{background:var(--primary);color:var(--primary-foreground)}
.btn--primary:hover{filter:brightness(1.08)}
.btn--outline{background:transparent;border-color:var(--input);color:var(--foreground)}
.btn--outline:hover{background:var(--accent)}
@media (min-width:480px){.btn{flex:0 0 auto}}
@media (prefers-reduced-motion:reduce){.btn{transition:none}.btn:active{transform:none}}
`;

/** Logo semplice: un quadrato con un'onda, colore primario del design system. */
export const LOGO_SVG =
  '<svg class="logo" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' +
  '<rect class="logo-mark" width="24" height="24" rx="6"/>' +
  '<path class="logo-glyph" d="M6 8.5h2.2l1.8 6 1.8-6H14l1.8 6 1.8-6H20"/>' +
  '</svg>';

/** Escape dei cinque caratteri HTML. `&` va per primo, altrimenti si raddoppia. */
export const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export type PageParts = {
  /** Titolo del documento, già in forma leggibile: viene escapato qui. */
  readonly title: string;
  /** HTML interno della card. Chi lo costruisce deve aver già escapato i dati dinamici. */
  readonly content: string;
  /** Card più larga, per le pagine con più testo (landing). */
  readonly wide?: boolean;
};

/** Documento HTML completo: brand, card centrata, CSS inline. */
export const documentHtml = (parts: PageParts): string => {
  const cardClass = parts.wide === true ? 'card card--wide' : 'card';
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(parts.title)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<div class="page">
<header class="brand">${LOGO_SVG}<span>WeBeep</span></header>
<main class="${cardClass}">
${parts.content}
</main>
</div>
</body>
</html>
`;
};

export type BadgeTone = 'info' | 'error';

/** Badge a tinta (8% in chiaro, 16% in scuro): sempre con una parola. */
export const badgeHtml = (tone: BadgeTone, label: string): string =>
  `<span class="badge badge--${tone}">${escapeHtml(label)}</span>`;

const ERROR_BADGE_LABEL = 'errore';

/** Contenuto standard delle pagine di errore: badge, titolo, messaggio. */
export const errorContent = (title: string, message: string): string =>
  [badgeHtml('error', ERROR_BADGE_LABEL), `<h1>${escapeHtml(title)}</h1>`, `<p>${escapeHtml(message)}</p>`].join(
    '\n',
  );

/** Risposta HTML con le intestazioni di sicurezza: nosniff, DENY, no-store. */
export const documentResponse = (status: number, html: string, contentSecurityPolicy: string): Response =>
  new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': contentSecurityPolicy,
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    },
  });
