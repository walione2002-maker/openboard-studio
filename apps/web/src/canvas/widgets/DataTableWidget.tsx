import React, { useState } from 'react';
import { ArrowUpDown, Download, ExternalLink, Link2, Plus, Trash2, Upload } from 'lucide-react';
import type { BoardElement } from '@openboard/shared';

type DataTableEl = Extract<BoardElement, { type: 'data_table' }>;

interface DataTableWidgetProps {
  element: DataTableEl;
  canEdit: boolean;
  onUpdate: (next: DataTableEl) => void;
  onPushExternal: (subItemId: string, title: string, status: string, priority: string) => void;
}

export const DataTableWidget: React.FC<DataTableWidgetProps> = ({
  element,
  canEdit,
  onUpdate,
  onPushExternal,
}) => {
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const sortedRows = [...element.rows].sort((a, b) => {
    if (!sortCol) return 0;
    const va = String(a.cells[sortCol] ?? '');
    const vb = String(b.cells[sortCol] ?? '');
    return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
  });

  function updateCell(rowId: string, colId: string, val: string | number | boolean) {
    if (!canEdit) return;
    onUpdate({
      ...element,
      rows: element.rows.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [colId]: val } } : r)),
      updatedAt: Date.now(),
    });
  }

  function addRow() {
    if (!canEdit) return;
    const cells: Record<string, string | number | boolean> = {};
    for (const col of element.columns) {
      cells[col.id] = col.kind === 'checkbox' ? false : col.options?.[0] ?? '';
    }
    onUpdate({
      ...element,
      rows: [...element.rows, { id: `row_${Math.random().toString(36).slice(2, 8)}`, cells }],
      height: Math.max(element.height, 140 + (element.rows.length + 1) * 40),
      updatedAt: Date.now(),
    });
  }

  function addColumn() {
    if (!canEdit) return;
    const name = `Col ${element.columns.length + 1}`;
    onUpdate({
      ...element,
      columns: [...element.columns, { id: `col_${Math.random().toString(36).slice(2, 7)}`, name, kind: 'text', width: 130 }],
      width: element.width + 130,
      updatedAt: Date.now(),
    });
  }

  function exportCsv() {
    const header = element.columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(',');
    const body = element.rows.map((r) =>
      element.columns.map((c) => `"${String(r.cells[c.id] ?? '').replace(/"/g, '""')}"`).join(','),
    );
    const blob = new Blob([[header, ...body].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${element.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function importCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !canEdit) return;
    void file.text().then((txt) => {
      const lines = txt.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) return;
      const headers = lines[0]!.split(',').map((h) => h.replace(/^"|"$/g, '').trim());
      const cols = headers.map((name, i) => ({
        id: `col_${i}`,
        name: name || `Column ${i + 1}`,
        kind: 'text' as const,
        width: 140,
      }));
      const rows = lines.slice(1).map((line) => {
        const vals = line.split(',').map((v) => v.replace(/^"|"$/g, '').trim());
        const cells: Record<string, string> = {};
        cols.forEach((c, idx) => {
          cells[c.id] = vals[idx] ?? '';
        });
        return { id: `row_${Math.random().toString(36).slice(2, 8)}`, cells };
      });
      onUpdate({
        ...element,
        columns: cols,
        rows,
        width: Math.max(520, cols.length * 145),
        height: Math.max(240, 120 + rows.length * 40),
        updatedAt: Date.now(),
      });
    });
  }

  return (
    <div
      className="w-full h-full bg-white rounded-xl border border-slate-300 shadow-sm flex flex-col overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="px-3 py-2 bg-slate-900 text-white flex items-center justify-between gap-2 text-xs">
        <input
          type="text"
          value={element.title}
          readOnly={!canEdit}
          onChange={(e) => onUpdate({ ...element, title: e.target.value, updatedAt: Date.now() })}
          className="bg-transparent font-bold text-white outline-none flex-1 min-w-0"
        />
        <div className="flex items-center gap-1.5">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={addRow}
                className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 font-semibold flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> Row
              </button>
              <button
                type="button"
                onClick={addColumn}
                className="px-2 py-0.5 rounded bg-slate-700 hover:bg-slate-600 font-semibold"
              >
                + Col
              </button>
              <label className="px-2 py-0.5 rounded bg-slate-700 hover:bg-slate-600 font-semibold cursor-pointer flex items-center gap-1">
                <Upload className="w-3 h-3" /> CSV
                <input type="file" accept=".csv" onChange={importCsv} className="hidden" />
              </label>
            </>
          )}
          <button
            type="button"
            onClick={exportCsv}
            className="px-2 py-0.5 rounded bg-slate-700 hover:bg-slate-600 font-semibold flex items-center gap-1"
            title="Export CSV"
          >
            <Download className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs border-collapse">
          <thead className="bg-slate-100 sticky top-0 z-10">
            <tr>
              {element.columns.map((col) => (
                <th key={col.id} className="border-b border-r border-slate-200 px-2 py-1.5 text-left font-bold text-slate-700">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">{col.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (sortCol === col.id) setSortAsc(!sortAsc);
                        else {
                          setSortCol(col.id);
                          setSortAsc(true);
                        }
                      }}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </div>
                </th>
              ))}
              <th className="border-b border-slate-200 px-2 py-1.5 text-left font-bold text-slate-500 w-24">Sync</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => {
              const titleCol = element.columns.find((c) => c.kind === 'text') ?? element.columns[0];
              const statusCol = element.columns.find((c) => c.kind === 'status');
              const prioCol = element.columns.find((c) => c.kind === 'priority');
              return (
                <tr key={row.id} className="hover:bg-slate-50">
                  {element.columns.map((col) => {
                    const val = row.cells[col.id];
                    return (
                      <td key={col.id} className="border-b border-r border-slate-200 px-2 py-1">
                        {col.kind === 'checkbox' ? (
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={Boolean(val)}
                            onChange={(e) => updateCell(row.id, col.id, e.target.checked)}
                            className="accent-indigo-600"
                          />
                        ) : col.options && col.options.length > 0 ? (
                          <select
                            disabled={!canEdit}
                            value={String(val ?? col.options[0])}
                            onChange={(e) => updateCell(row.id, col.id, e.target.value)}
                            className="w-full bg-transparent outline-none font-medium text-slate-800"
                          >
                            {col.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={col.kind === 'date' ? 'date' : col.kind === 'number' ? 'number' : 'text'}
                            readOnly={!canEdit}
                            value={String(val ?? '')}
                            onChange={(e) => updateCell(row.id, col.id, e.target.value)}
                            className="w-full bg-transparent outline-none text-slate-800"
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className="border-b border-slate-200 px-2 py-1">
                    <div className="flex items-center gap-1">
                      {row.externalLink ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono text-[10px] font-bold">
                          <ExternalLink className="w-2.5 h-2.5" />
                          {row.externalLink.externalKey}
                        </span>
                      ) : (
                        canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              onPushExternal(
                                row.id,
                                String(titleCol ? row.cells[titleCol.id] || 'Table Item' : 'Table Item'),
                                String(statusCol ? row.cells[statusCol.id] || 'To Do' : 'To Do'),
                                String(prioCol ? row.cells[prioCol.id] || 'Medium' : 'Medium'),
                              )
                            }
                            className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[10px] font-semibold flex items-center gap-0.5"
                            title="Sync row to Jira / Azure DevOps / Sandbox"
                          >
                            <Link2 className="w-2.5 h-2.5" /> Sync
                          </button>
                        )
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdate({
                              ...element,
                              rows: element.rows.filter((r) => r.id !== row.id),
                              updatedAt: Date.now(),
                            })
                          }
                          className="text-slate-300 hover:text-rose-500 ml-auto"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
