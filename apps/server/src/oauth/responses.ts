/*
 * Risposte del modulo OAuth. Gli errori dei percorsi OAuth seguono RFC 6749 §5.2
 * (`{ error, error_description }`); ogni risposta porta `Cache-Control: no-store`.
 */
import { emptyResponse, jsonResponse } from '../http/responses.js';

export const oauthError = (status: number, error: string, description: string): Response =>
  jsonResponse(status, { error, error_description: description });

/** Redirect 302 verso `redirect_uri` (RFC 6749 §4.1.2). */
export const redirectResponse = (location: string): Response =>
  emptyResponse(302, { Location: location });

export const methodNotAllowed = (allow: string): Response => emptyResponse(405, { Allow: allow });
