import { useMemo, useState } from 'react';
import { Braces, ChevronDown, ChevronRight, FileCode2, FileText, Folder, FolderOpen, Settings2 } from 'lucide-react';

interface Branch { name: string; path: string; folders: Branch[]; files: string[] }

function toTree(paths: string[]): Branch {
  const root: Branch = { name: '', path: '', folders: [], files: [] };
  for (const path of [...paths].sort((a, b) => a.localeCompare(b))) {
    const parts = path.split('/');
    let at = root;
    parts.slice(0, -1).forEach((name, i) => {
      let next = at.folders.find((f) => f.name === name);
      if (!next) at.folders.push(next = { name, path: parts.slice(0, i + 1).join('/'), folders: [], files: [] });
      at = next;
    });
    at.files.push(path);
  }
  return root;
}

function iconOf(path: string) {
  if (/\.(ts|tsx|js|py)$/.test(path)) return FileCode2;
  if (/\.json$/.test(path)) return Braces;
  if (/\.(ya?ml|ini|toml|cfg)$|(^|\/)\.[^/]+$/.test(path)) return Settings2;
  return FileText;
}

const ROW = 'flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left font-mono';
const indent = (level: number) => ({ paddingLeft: `${level * 14 + 6}px` });

/** Files in their folders, as an editor shows them: folders first, each one opens and closes. */
export function FileTree({ rootName, paths, selected, onSelect }: { rootName: string; paths: string[]; selected: string; onSelect: (path: string) => void }) {
  const tree = useMemo(() => toTree(paths), [paths]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (path: string) => setClosed((old) => { const next = new Set(old); if (!next.delete(path)) next.add(path); return next; });

  const folder = (branch: Branch, level: number) => {
    const open = !closed.has(branch.path);
    const Chevron = open ? ChevronDown : ChevronRight;
    const Icon = open ? FolderOpen : Folder;
    return (
      <li key={branch.path || '/'}>
        <button type="button" aria-expanded={open} onClick={() => toggle(branch.path)} style={indent(level)} className={`${ROW} font-medium text-slate-900 hover:bg-slate-50`}>
          <Chevron className="h-3 w-3 shrink-0 text-slate-400" />
          <Icon className="h-3.5 w-3.5 shrink-0 text-blue-700" />
          <span className="truncate">{branch.name || rootName}</span>
        </button>
        {open && (
          <ul>
            {branch.folders.map((f) => folder(f, level + 1))}
            {branch.files.map((path) => {
              const FileIcon = iconOf(path);
              const current = path === selected;
              return (
                <li key={path}>
                  <button type="button" aria-current={current} title={path} onClick={() => onSelect(path)} style={indent(level + 1)} className={`${ROW} ${current ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}>
                    <span className="w-3 shrink-0" />
                    <FileIcon className={`h-3.5 w-3.5 shrink-0 ${current ? 'text-blue-700' : 'text-slate-400'}`} />
                    <span className="truncate">{path.split('/').pop()}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };
  return <ul>{folder(tree, 0)}</ul>;
}
