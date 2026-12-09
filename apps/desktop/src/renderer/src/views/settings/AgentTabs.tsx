import { Button } from '@webeep/ui-kit';
import type { ReactNode } from 'react';
import type { AgentClient, AgentClientId } from './agentClients';

export type AgentTabsProps = {
  readonly clients: readonly AgentClient[];
  readonly selectedId: AgentClientId | undefined;
  readonly onSelect: (id: AgentClientId) => void;
};

/* Schede a pulsanti (segmented control): la scelta attiva è una superficie `card` con bordo, le altre `ghost`. */
export const AgentTabs = ({ clients, selectedId, onSelect }: AgentTabsProps): ReactNode => (
  <div role="group" aria-label="scegli il client" className="flex flex-wrap gap-1 self-start rounded-control border bg-muted p-0.5">
    {clients.map((client) => {
      const active = client.id === selectedId;
      return (
        <Button
          key={client.id}
          variant="ghost"
          size="sm"
          className={active ? 'border-border bg-card shadow-xs hover:bg-card' : undefined}
          aria-pressed={active}
          onClick={() => onSelect(client.id)}
        >
          {client.label}
        </Button>
      );
    })}
  </div>
);
