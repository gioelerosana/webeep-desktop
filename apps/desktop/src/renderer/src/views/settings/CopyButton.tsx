import { Button } from '@webeep/ui-kit';
import { Check, Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCopyToClipboard } from './useCopyToClipboard';

export type CopyButtonProps = {
  readonly text: string;
};

const COPY_LABEL = 'copia';
const COPIED_LABEL = 'copiato';
const FAILED_MESSAGE = 'impossibile copiare: seleziona il testo a mano';

/** Pulsante "copia" con conferma temporanea; se gli appunti non vanno, lo dice in italiano. */
export const CopyButton = ({ text }: CopyButtonProps): ReactNode => {
  const clipboard = useCopyToClipboard();
  const copied = clipboard.status === 'copied';

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Button
        variant="ghost"
        size="xs"
        icon={copied ? <Check /> : <Copy />}
        onClick={() => void clipboard.copy(text)}
      >
        {copied ? COPIED_LABEL : COPY_LABEL}
      </Button>
      {clipboard.status === 'failed' ? (
        <span role="status" className="text-2xs text-error-foreground">
          {FAILED_MESSAGE}
        </span>
      ) : null}
    </div>
  );
};
