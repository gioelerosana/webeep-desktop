import { resolveModuleFilePath, type CourseModule } from '@webeep/moodle-api';
import { cn } from '@webeep/ui-kit';
import { ChevronDown, FileText } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { fileMeta } from './courseContent';
import { FileRow } from './FileRow';
import type { FolderNode } from './folderTree';
import { moduleIcon } from './moduleIcon';
import { SubfolderRow } from './SubfolderRow';
import type { CourseFileActions } from './useCourseFileActions';

const CHILD_DEPTH = 1;
const ROW_CLASS =
  'flex w-full items-center gap-3 py-2.5 pl-4 pr-4 text-left outline-none hover:bg-accent focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]';

export type FolderRowProps = {
  readonly module: CourseModule;
  readonly tree: FolderNode;
  readonly sectionName: string;
  readonly fileActions: CourseFileActions;
  /** Quando la ricerca è attiva la cartella si espande da sola per mostrare i risultati. */
  readonly forceExpanded?: boolean;
};

/** Cartella o risorsa con più file: si espande in sottocartelle e file, indentati per livello. */
export const FolderRow = ({
  module,
  tree,
  sectionName,
  fileActions,
  forceExpanded = false,
}: FolderRowProps): ReactNode => {
  const [expanded, setExpanded] = useState(false);
  // Durante la ricerca lo stato è separato da quello manuale: svuotando il filtro si torna allo stato precedente.
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [wasForced, setWasForced] = useState(forceExpanded);
  if (forceExpanded !== wasForced) {
    setWasForced(forceExpanded);
    setSearchCollapsed(false);
  }

  const isExpanded = forceExpanded ? !searchCollapsed : expanded;
  const Icon = moduleIcon(module.modname);

  const toggle = (): void => {
    if (forceExpanded) setSearchCollapsed((current) => !current);
    else setExpanded((current) => !current);
  };

  return (
    <div>
      <button type="button" aria-expanded={isExpanded} onClick={toggle} className={ROW_CLASS}>
        {Icon ? <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : null}
        <span className="min-w-0 flex-1 truncate text-sm">{module.name}</span>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{tree.fileCount} file</span>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-sheet motion-reduce:transition-none',
            isExpanded && 'rotate-180',
          )}
        />
      </button>
      {isExpanded ? (
        <div className="divide-y border-t">
          {tree.folders.map((folder) => (
            <SubfolderRow
              key={folder.path}
              node={folder}
              depth={CHILD_DEPTH}
              sectionName={sectionName}
              folderName={module.name}
              fileActions={fileActions}
              forceExpanded={forceExpanded}
            />
          ))}
          {tree.files.map((file) => (
            <FileRow
              key={file.fileurl}
              icon={FileText}
              name={file.filename}
              meta={fileMeta(file)}
              file={file}
              sectionName={sectionName}
              folderName={module.name}
              filePath={resolveModuleFilePath(file)}
              depth={CHILD_DEPTH}
              fileActions={fileActions}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
