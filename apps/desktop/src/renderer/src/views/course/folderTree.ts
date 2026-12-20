/*
 * Albero delle sottocartelle di un modulo `mod_folder`: raggruppamento puro dei
 * file a partire dal percorso Moodle, filtro ricorsivo per la ricerca e calcolo
 * dell'indentazione per la vista. Nessun React qui.
 */
import { parseRelativePathSegments, resolveModuleFilePath } from '@webeep/moodle-api';
import type { CourseFile } from './courseContent';

const LOCALE = 'it-IT';
const COMPARE_OPTIONS: Intl.CollatorOptions = { numeric: true, sensitivity: 'base' };
const ROOT_PATH = '/';
const PATH_SEPARATOR = '/';
const ROOT_NAME = '';
const ROOT_DEPTH = 0;
const EMPTY_COUNT = 0;
const EQUAL_ORDER = 0;

/** Padding base (in pixel) di una riga non indentata, allineato a `pl-4`. */
export const BASE_PADDING_PX = 16;
/** Incremento orizzontale (in pixel) per ogni livello di annidamento. */
export const INDENT_STEP_PX = 20;
/** Profondità massima oltre la quale l'indentazione si ferma per preservare spazio leggibile. */
export const MAX_INDENT_DEPTH = 5;

/** Nodo dell'albero di una cartella: radice (nome vuoto, path `"/"`) o sottocartella. */
export type FolderNode = {
  readonly name: string;
  readonly path: string;
  readonly folders: readonly FolderNode[];
  readonly files: readonly CourseFile[];
  readonly fileCount: number;
};

type FileEntry = {
  readonly file: CourseFile;
  readonly segments: readonly string[];
};

const compareNames = (left: string, right: string): number => left.localeCompare(right, LOCALE, COMPARE_OPTIONS);

const compareFiles = (left: CourseFile, right: CourseFile): number => {
  const byName = compareNames(left.filename, right.filename);
  // A parità di nome nella stessa cartella, l'URL garantisce un ordine stabile.
  return byName !== EQUAL_ORDER ? byName : left.fileurl.localeCompare(right.fileurl);
};

const groupByFirstSegment = (entries: readonly FileEntry[]): ReadonlyMap<string, readonly FileEntry[]> => {
  const groups = new Map<string, readonly FileEntry[]>();
  entries.forEach((entry) => {
    const [head, ...tail] = entry.segments;
    if (head === undefined) return;
    const existing = groups.get(head) ?? [];
    groups.set(head, [...existing, { file: entry.file, segments: tail }]);
  });
  return groups;
};

const buildNode = (name: string, path: string, entries: readonly FileEntry[]): FolderNode => {
  const directFiles = entries
    .filter((entry) => entry.segments.length === EMPTY_COUNT)
    .map((entry) => entry.file)
    .sort(compareFiles);

  const nestedEntries = entries.filter((entry) => entry.segments.length > EMPTY_COUNT);
  const folders = [...groupByFirstSegment(nestedEntries).entries()]
    .sort(([leftName], [rightName]) => compareNames(leftName, rightName))
    .map(([folderName, childEntries]) =>
      buildNode(folderName, `${path}${folderName}${PATH_SEPARATOR}`, childEntries),
    );

  const nestedFileCount = folders.reduce((total, folder) => total + folder.fileCount, EMPTY_COUNT);
  return {
    name,
    path,
    folders,
    files: directFiles,
    fileCount: directFiles.length + nestedFileCount,
  };
};

/** Costruisce l'albero delle sottocartelle a partire dall'elenco piatto dei file di un modulo. */
export const buildFolderTree = (files: readonly CourseFile[]): FolderNode => {
  const entries: readonly FileEntry[] = files.map((file) => ({
    file,
    segments: parseRelativePathSegments(resolveModuleFilePath(file)),
  }));
  return buildNode(ROOT_NAME, ROOT_PATH, entries);
};

const matchesQuery = (value: string, normalizedQuery: string): boolean =>
  value.toLocaleLowerCase(LOCALE).includes(normalizedQuery);

const filterNode = (node: FolderNode, normalizedQuery: string): FolderNode | null => {
  // Se il nome di una sottocartella corrisponde, l'intero suo sottoalbero è un risultato valido.
  if (node.name.length > EMPTY_COUNT && matchesQuery(node.name, normalizedQuery)) return node;

  const folders = node.folders
    .map((child) => filterNode(child, normalizedQuery))
    .filter((child): child is FolderNode => child !== null);
  const files = node.files.filter((file) => matchesQuery(file.filename, normalizedQuery));
  const fileCount = files.length + folders.reduce((total, folder) => total + folder.fileCount, EMPTY_COUNT);

  if (fileCount === EMPTY_COUNT) return null;
  return { ...node, folders, files, fileCount };
};

/**
 * Filtra l'albero rispetto a una query di ricerca: mantiene le sottocartelle il cui nome
 * corrisponde (con tutti i loro file) e i file che contengono la query, ricalcolando `fileCount`.
 * Con `keepAll` vero o query vuota restituisce il nodo invariato.
 */
export const filterFolderTree = (node: FolderNode, query: string, keepAll: boolean): FolderNode | null => {
  const normalizedQuery = query.trim().toLocaleLowerCase(LOCALE);
  if (keepAll || normalizedQuery.length === EMPTY_COUNT) return node;
  return filterNode(node, normalizedQuery);
};

/** Padding sinistro in pixel per una riga annidata a profondità `depth`, limitato a `MAX_INDENT_DEPTH`. */
export const rowPaddingLeft = (depth: number): number => {
  const clampedDepth = Math.min(Math.max(depth, ROOT_DEPTH), MAX_INDENT_DEPTH);
  return BASE_PADDING_PX + clampedDepth * INDENT_STEP_PX;
};
