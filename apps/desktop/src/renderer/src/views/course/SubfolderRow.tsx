import { resolveModuleFilePath } from '@webeep/moodle-api';
import { cn } from '@webeep/ui-kit';
import { ChevronRight, FileText, Folder, FolderOpen } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { fileMeta } from './courseContent';
import { FileRow } from './FileRow';
import { MAX_INDENT_DEPTH, rowPaddingLeft, type FolderNode } from './folderTree';
import type { CourseFileActions } from './useCourseFileActions';

const DEPTH_STEP = 1;
const ROW_CLASS =
  'flex w-full items-center gap-3 py-2.5 pr-4 text-left outline-none hover:bg-accent focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]';

export type SubfolderRowProps = {
  readonly node: FolderNode;
  readonly depth: number;
  readonly sectionName: string;
  readonly folderName: string;
  readonly fileActions: CourseFileActions;
  /** Quando la ricerca è attiva la sottocartella si apre da sola, restando richiudibile a mano. */
  readonly forceExpanded: boolean;
};

/** Sottocartella di un modulo `mod_folder`: riga collassabile che si espande nei propri figli. */
export const SubfolderRow = ({
  node,
  depth,
  sectionName,
  folderName,
  fileActions,
  forceExpanded,
}: SubfolderRowProps): ReactNode => {
  const [expanded, setExpanded] = useState(false);
  // Durante la ricerca lo stato è separato da quello manuale: svuotando il filtro si torna allo stato precedente.
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [wasForced, setWasForced] = useState(forceExpanded);
  if (forceExpanded !== wasForced) {
    setWasForced(forceExpanded);
    setSearchCollapsed(false);
  }

  const isExpanded = forceExpanded ? !searchCollapsed : expanded;
  const FolderIcon = isExpanded ? FolderOpen : Folder;
  const nextDepth = depth + DEPTH_STEP;

  const toggle = (): void => {
    if (forceExpanded) setSearchCollapsed((current) => !current);
    else setExpanded((current) => !current);
  };

  return (
    <div>
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={toggle}
        className={ROW_CLASS}
        style={{ paddingLeft: rowPaddingLeft(depth) }}
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-sheet motion-reduce:transition-none',
            isExpanded && 'rotate-90',
          )}
        />
        <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">{node.name}</span>
          {depth > MAX_INDENT_DEPTH ? (
            <span className="truncate font-mono text-2xs text-muted-foreground">{node.path}</span>
          ) : null}
        </span>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{node.fileCount} file</span>
      </button>
      {isExpanded ? (
        <div className="divide-y border-t">
          {node.folders.map((child) => (
            <SubfolderRow
              key={child.path}
              node={child}
              depth={nextDepth}
              sectionName={sectionName}
              folderName={folderName}
              fileActions={fileActions}
              forceExpanded={forceExpanded}
            />
          ))}
          {node.files.map((file) => (
            <FileRow
              key={file.fileurl}
              icon={FileText}
              name={file.filename}
              meta={fileMeta(file)}
              file={file}
              sectionName={sectionName}
              folderName={folderName}
              filePath={resolveModuleFilePath(file)}
              depth={nextDepth}
              fileActions={fileActions}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
