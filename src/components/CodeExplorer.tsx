import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';

export interface ProjectFileEntry {
  path: string;
  name: string;
  category: 'core' | 'dashboard' | 'tests' | 'sample_data' | 'config';
  bytes: number;
  lines: number;
}

interface CodeExplorerProps {
  files: ProjectFileEntry[];
}

export const CodeExplorer: React.FC<CodeExplorerProps> = ({ files }) => {
  const [selectedPath, setSelectedPath] = useState<string>('src/georef.py');
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (files.length > 0 && !files.some((f) => f.path === selectedPath)) {
      setSelectedPath(files[0].path);
    }
  }, [files, selectedPath]);

  useEffect(() => {
    if (!selectedPath) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/source-file?path=${encodeURIComponent(selectedPath)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (active) {
          setContent(data.content || '');
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError((err as Error).message);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [selectedPath]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedPath.split('/').pop() || 'source.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const grouped: Record<string, ProjectFileEntry[]> = {
    'Core Pipeline (src/)': files.filter((f) => f.category === 'core'),
    'Dashboard & Entrypoint': files.filter((f) => f.category === 'dashboard' || f.name === 'run_pipeline.py'),
    'Tests': files.filter((f) => f.category === 'tests'),
    'Sample Data & Fixtures': files.filter((f) => f.category === 'sample_data'),
    'Config & Docs': files.filter((f) => f.category === 'config' && f.name !== 'run_pipeline.py'),
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <aside className="lg:col-span-4 bg-[#0B0F17] border border-slate-800 rounded-lg p-4 max-h-[680px] overflow-y-auto">
        <h2 className="text-sm font-semibold text-slate-100 mb-3">
          Project Files ({files.length})
        </h2>
        <div className="space-y-4">
          {Object.entries(grouped).map(([groupName, groupFiles]) =>
            groupFiles.length === 0 ? null : (
              <div key={groupName}>
                <div className="text-xs font-medium text-slate-400 mb-1.5">{groupName}</div>
                <div className="space-y-1">
                  {groupFiles.map((f) => {
                    const active = f.path === selectedPath;
                    return (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => setSelectedPath(f.path)}
                        className={`w-full text-left px-2.5 py-2 rounded text-xs flex items-center justify-between transition-colors ${
                          active
                            ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                            : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate font-mono">
                          <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{f.path}</span>
                        </span>
                        <span className="text-slate-500 font-mono tabular-nums ml-2 shrink-0">
                          {f.lines}L
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ),
          )}
        </div>
      </aside>

      <section className="lg:col-span-8 bg-[#0B0F17] border border-slate-800 rounded-lg overflow-hidden flex flex-col max-h-[680px]">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-[#0F141E]">
          <span className="text-xs font-mono text-slate-200 truncate">
            disaster_response_ai/{selectedPath}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 rounded border border-slate-700 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="px-3 py-1.5 rounded border border-slate-700 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-4 bg-[#070A10]">
          {loading ? (
            <div className="text-xs text-slate-400 font-mono">Loading {selectedPath}...</div>
          ) : error ? (
            <div className="text-xs text-red-400 font-mono">Error loading file: {error}</div>
          ) : (
            <pre className="text-xs font-mono text-slate-200 leading-relaxed whitespace-pre">
              {content}
            </pre>
          )}
        </div>
      </section>
    </div>
  );
};
