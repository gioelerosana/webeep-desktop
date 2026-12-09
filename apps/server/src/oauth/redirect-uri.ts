/*
 * Regole dei redirect_uri (RFC 8252 §7.3, D3). Il confronto loopback ignora la porta: un
 * client desktop apre una porta libera a ogni accesso, quindi non si può registrarla.
 */
import { HTTP_PROTOCOL, HTTPS_PROTOCOL, LOOPBACK_HOSTS } from './constants.js';

/** Vero se `value` è un URL http verso localhost, 127.0.0.1 o [::1] (qualsiasi porta). */
export const isLoopbackUri = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === HTTP_PROTOCOL && LOOPBACK_HOSTS.has(url.hostname);
};

/**
 * Un redirect_uri è ammesso in registrazione se è assoluto, senza frammento, e: https, oppure
 * http loopback.
 */
export const isAllowedRedirectUri = (value: string): boolean => {
  if (!URL.canParse(value) || value.includes('#')) return false;
  const url = new URL(value);
  if (url.protocol === HTTPS_PROTOCOL) return true;
  return isLoopbackUri(value);
};

/**
 * Corrispondenza tra un redirect_uri registrato e quello richiesto in `/authorize`: identici,
 * oppure entrambi loopback http con stesso hostname, percorso e query, e porta qualsiasi.
 * Il frammento non è ammesso nella richiesta.
 */
export const redirectUriMatches = (registered: string, requested: string): boolean => {
  if (registered === requested) return true;
  if (requested.includes('#') || !isLoopbackUri(registered) || !isLoopbackUri(requested)) return false;
  const left = new URL(registered);
  const right = new URL(requested);
  return left.hostname === right.hostname && left.pathname === right.pathname && left.search === right.search;
};
