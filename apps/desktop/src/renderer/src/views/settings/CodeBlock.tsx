import type { ReactNode } from 'react';
import { CopyButton } from './CopyButton';

export type CodeBlockProps = {
  readonly code: string;
};

/** Testo mono da copiare: si seleziona tutto con un clic, e su schermi stretti scorre dentro il blocco, non la pagina. */
export const CodeBlock = ({ code }: CodeBlockProps): ReactNode => (
  <div className="flex min-w-0 items-start gap-2 rounded-control border bg-muted py-2 pr-2 pl-3">
    <pre className="min-w-0 flex-1 select-all overflow-x-auto whitespace-pre font-mono text-2xs leading-4 text-foreground">
      {code}
    </pre>
    <CopyButton text={code} />
  </div>
);
