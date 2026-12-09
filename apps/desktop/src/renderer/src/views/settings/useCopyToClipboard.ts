/*
 * Copia negli appunti con feedback temporaneo. Ogni istanza ha il proprio stato: una card
 * con più pulsanti "copia" ne usa un'istanza per pulsante. Un errore resta visibile
 * (`failed`) e non viene inghiottito: si registra nel log senza il testo copiato.
 */
import { useEffect, useState } from 'react';

/** Quanto resta visibile "copiato" (o l'errore) prima di tornare al pulsante normale. */
export const COPY_FEEDBACK_MS = 2_000;

export type CopyStatus = 'idle' | 'copied' | 'failed';

export type CopyController = {
  readonly status: CopyStatus;
  /** Copia il testo. Non lancia: l'esito è in `status`. */
  readonly copy: (text: string) => Promise<void>;
};

type CopyFeedback = {
  readonly status: CopyStatus;
  /** Cambia a ogni copia, così una seconda copia riavvia il timer anche se lo stato è lo stesso. */
  readonly attempt: number;
};

const IDLE: CopyFeedback = { status: 'idle', attempt: 0 };

export const useCopyToClipboard = (): CopyController => {
  const [feedback, setFeedback] = useState<CopyFeedback>(IDLE);

  useEffect(() => {
    if (feedback.status === 'idle') return undefined;
    const timer = setTimeout(() => setFeedback((current) => ({ ...current, status: 'idle' })), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copy = async (text: string): Promise<void> => {
    let status: CopyStatus = 'copied';
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      // Il testo non va nel log: qui basta sapere che la copia non è riuscita.
      console.warn('[copia] appunti non disponibili', error instanceof Error ? error.name : 'errore sconosciuto');
      status = 'failed';
    }
    setFeedback((current) => ({ status, attempt: current.attempt + 1 }));
  };

  return { status: feedback.status, copy };
};
