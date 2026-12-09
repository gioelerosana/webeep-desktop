/*
 * Stato della sezione "collega un agente": indirizzo del connettore (`<server>/mcp`), client
 * elencati e scheda scelta. L'indirizzo deriva dall'origine salvata dal main, quindi non porta
 * segreti: nessun token passa per il renderer.
 */
import { useMemo, useState } from 'react';
import { buildAgentClients, MCP_PATH, type AgentClient, type AgentClientId } from './agentClients';

export type AgentClientsController = {
  /** Indirizzo del connettore, `undefined` se il server salvato non è un URL valido (la sezione non si mostra). */
  readonly mcpUrl: string | undefined;
  readonly clients: readonly AgentClient[];
  readonly selected: AgentClient | undefined;
  readonly select: (id: AgentClientId) => void;
};

/** `new URL(path, base)` sostituisce l'eventuale percorso e rispetta lo slash finale: l'esito è sempre `<origine>/mcp`. */
const toMcpUrl = (serverUrl: string): string | undefined => {
  try {
    return new URL(MCP_PATH, serverUrl).href;
  } catch {
    return undefined;
  }
};

const DEFAULT_CLIENT: AgentClientId = 'claude';

export const useAgentClients = (serverUrl: string): AgentClientsController => {
  const [selectedId, setSelectedId] = useState<AgentClientId>(DEFAULT_CLIENT);
  const mcpUrl = useMemo(() => toMcpUrl(serverUrl), [serverUrl]);
  const clients = useMemo(() => (mcpUrl === undefined ? [] : buildAgentClients(mcpUrl)), [mcpUrl]);
  const selected = clients.find((client) => client.id === selectedId) ?? clients[0];

  return { mcpUrl, clients, selected, select: setSelectedId };
};
