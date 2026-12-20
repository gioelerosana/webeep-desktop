import { Button, cn } from '@webeep/ui-kit';
import { Download, Eye, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DownloadableFile } from './courseContent';
import { FileStatus } from './FileStatus';
import { rowPaddingLeft } from './folderTree';
import type { CourseFileActions } from './useCourseFileActions';

const ROOT_DEPTH = 0;
const DEFAULT_PADDING = 'pl-4';

export type FileRowProps = {
  readonly icon: LucideIcon;
  readonly name: string;
  readonly meta: string;
  readonly file: DownloadableFile;
  readonly sectionName: string;
  /** Nome del modulo cartella (`mod_folder`), se il file sta dentro una cartella. */
  readonly folderName?: string;
  /** Percorso relativo Moodle del file dentro la cartella. */
  readonly filePath?: string;
  /** Livello di annidamento nell'albero: `0` per file in radice di sezione o pagina. */
  readonly depth?: number;
  readonly fileActions: CourseFileActions;
};

/** Un file del corso: il nome apre il file; a destra stato e azioni "Apri" e "Scarica". */
export const FileRow = ({
  icon: Icon,
  name,
  meta,
  file,
  sectionName,
  folderName,
  filePath,
  depth = ROOT_DEPTH,
  fileActions,
}: FileRowProps): ReactNode => {
  const state = fileActions.stateOf(file.fileurl);
  const isRunning = state?.status === 'running';
  const isOpening = state?.status === 'running' && state.action === 'open';
  const isDownloading = state?.status === 'running' && state.action === 'download';
  const requestFile: DownloadableFile =
    folderName !== undefined || filePath !== undefined
      ? { ...file, folderName: folderName ?? file.folderName, filePath: filePath ?? file.filePath }
      : file;

  return (
    <div
      className={cn('group flex items-center gap-3 py-2.5 pr-4 hover:bg-accent', depth === ROOT_DEPTH && DEFAULT_PADDING)}
      style={depth > ROOT_DEPTH ? { paddingLeft: rowPaddingLeft(depth) } : undefined}
    >
      <button
        type="button"
        onClick={() => fileActions.open(requestFile, sectionName)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">{name}</span>
          <span className="truncate text-2xs text-muted-foreground">{meta}</span>
        </span>
      </button>
      <FileStatus
        state={state}
        onReveal={state?.status === 'downloaded' ? () => fileActions.reveal(file.fileurl, state.path) : undefined}
      />
      <div
        className={cn(
          'flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100',
          state && 'opacity-100',
        )}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Apri"
          title="Apri"
          icon={<Eye />}
          loading={isOpening}
          disabled={isRunning}
          onClick={() => fileActions.open(requestFile, sectionName)}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Scarica"
          title="Scarica"
          icon={<Download />}
          loading={isDownloading}
          disabled={isRunning}
          onClick={() => fileActions.download(requestFile, sectionName)}
        />
      </div>
    </div>
  );
};
