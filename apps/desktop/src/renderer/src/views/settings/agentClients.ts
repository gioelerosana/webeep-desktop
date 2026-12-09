/*
 * Dati dei client MCP mostrati nella sezione "collega un agente". I comandi e le
 * configurazioni sono quelli del contratto del server (docs/SERVER.md, D10): il renderer
 * li costruisce solo dall'URL del connettore, che non contiene segreti.
 */

export type AgentClientId = 'claude' | 'claude-code' | 'gemini' | 'codex';

export type AgentClient = {
  readonly id: AgentClientId;
  readonly label: string;
  /** Testo da copiare così com'è (può essere più righe): va mostrato sopra i passi. */
  readonly command: string;
  /** Passi in italiano, in minuscolo, che si riferiscono al blocco qui sopra. */
  readonly steps: readonly string[];
};

export const MCP_PATH = '/mcp';

/** Indentazione del JSON di Gemini CLI: due spazi, come nel suo file di configurazione. */
const JSON_INDENT = 2;

/** Costruisce i client per un connettore: `mcpUrl` è l'indirizzo `<server>/mcp`. */
export const buildAgentClients = (mcpUrl: string): readonly AgentClient[] => [
  {
    id: 'claude',
    label: 'Claude',
    command: mcpUrl,
    steps: [
      'apri Impostazioni, poi Connettori',
      'scegli aggiungi connettore personalizzato',
      "incolla l'indirizzo qui sopra e autorizza l'accesso",
    ],
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    command: `claude mcp add --transport http webeep ${mcpUrl}`,
    steps: ['esegui il comando nel terminale', 'poi digita /mcp in Claude Code e accedi'],
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    command: JSON.stringify({ mcpServers: { webeep: { httpUrl: mcpUrl } } }, null, JSON_INDENT),
    steps: [
      'aggiungi la voce a ~/.gemini/settings.json: se c\'è già mcpServers, inserisci solo webeep',
      'poi digita /mcp auth webeep in Gemini CLI',
    ],
  },
  {
    id: 'codex',
    label: 'Codex',
    command: [`codex mcp add webeep --url ${mcpUrl}`, 'codex mcp login webeep'].join('\n'),
    steps: ['esegui i due comandi nel terminale', "il secondo apre l'accesso nel browser"],
  },
];
