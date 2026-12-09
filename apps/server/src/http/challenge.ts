/*
 * Sfida di autenticazione di `/mcp` (RFC 6750 e MCP Authorization 2025-11-25, contratto v3 D1).
 *
 * Il 401 porta `WWW-Authenticate` anche senza credenziali: i client come Gemini CLI fanno
 * `HEAD /mcp`, leggono l'header solo con il 401 e da lì avviano il login.
 */
import { PROTECTED_RESOURCE_ALIAS_PATH } from '../oauth/constants.js';
import { emptyResponse } from './responses.js';

const BEARER_CHALLENGE = 'Bearer';
const CHALLENGE_SEPARATOR = ', ';
const WWW_AUTHENTICATE_HEADER = 'WWW-Authenticate';
const SCOPE_VALUE = 'webeep:read';
const INVALID_TOKEN_ERROR = 'invalid_token';
const INVALID_TOKEN_DESCRIPTION = 'token non valido o scaduto';

/**
 * 401 vuoto per `/mcp`. Se il client ha inviato un header `Authorization` (`presented`), il
 * token è sbagliato o scaduto: si dice `invalid_token`. Senza header non c'è errore da dire.
 */
export const mcpUnauthorizedResponse = (publicUrl: string, presented: boolean): Response => {
  const parameters = [
    ...(presented ? [`error="${INVALID_TOKEN_ERROR}"`, `error_description="${INVALID_TOKEN_DESCRIPTION}"`] : []),
    `resource_metadata="${publicUrl}${PROTECTED_RESOURCE_ALIAS_PATH}"`,
    `scope="${SCOPE_VALUE}"`,
  ];
  return emptyResponse(401, {
    [WWW_AUTHENTICATE_HEADER]: `${BEARER_CHALLENGE} ${parameters.join(CHALLENGE_SEPARATOR)}`,
  });
};
