import type { ReactNode } from 'react';
import { AgentSnippet } from './AgentSnippet';
import { AgentTabs } from './AgentTabs';
import { CodeBlock } from './CodeBlock';
import { useAgentClients } from './useAgentClients';

export type ConnectAgentsProps = {
  /** Origine del server collegato, così come la salva il main. */
  readonly serverUrl: string;
};

const DESCRIPTION =
  "l'agente si collega a questo indirizzo: accedi con Authentik e autorizza. l'accesso è di sola lettura.";

/** Sezione per collegare un agente al server: indirizzo del connettore, poi i passi del client scelto. */
export const ConnectAgents = ({ serverUrl }: ConnectAgentsProps): ReactNode => {
  const agents = useAgentClients(serverUrl);
  if (agents.mcpUrl === undefined || agents.selected === undefined) return null;

  return (
    <section aria-label="collega un agente" className="flex flex-col gap-3 border-t px-4 py-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">collega un agente</h3>
        <p className="text-2xs text-muted-foreground">{DESCRIPTION}</p>
      </div>
      <CodeBlock code={agents.mcpUrl} />
      <AgentTabs clients={agents.clients} selectedId={agents.selected.id} onSelect={agents.select} />
      <AgentSnippet client={agents.selected} />
    </section>
  );
};
