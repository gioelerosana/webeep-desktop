import type { ReactNode } from 'react';
import type { AgentClient } from './agentClients';
import { CodeBlock } from './CodeBlock';

export type AgentSnippetProps = {
  readonly client: AgentClient;
};

/** Comando da copiare e passi per un client; il blocco viene prima, i passi lo spiegano. */
export const AgentSnippet = ({ client }: AgentSnippetProps): ReactNode => (
  <div className="flex flex-col gap-3">
    <CodeBlock code={client.command} />
    <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground marker:text-muted-foreground">
      {client.steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  </div>
);
