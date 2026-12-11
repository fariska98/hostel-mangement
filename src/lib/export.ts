import * as XLSX from "xlsx";

export interface ExportColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
}

function toAOA<T>(columns: ExportColumn<T>[], rows: T[]) {
  return [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) ?? ""))];
}

export function exportTable<T>(fileBase: string, columns: ExportColumn<T>[], rows: T[], format: "csv" | "xlsx", sheetName = "Report") {
  const ws = XLSX.utils.aoa_to_sheet(toAOA(columns, rows));
  ws["!cols"] = columns.map((c) => ({ wch: Math.max(10, Math.min(40, c.header.length + 4)) }));
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") {
    const csv = XLSX.utils.sheet_to_csv(ws);
    download(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }), `${fileBase}-${stamp}.csv`);
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
    XLSX.writeFile(wb, `${fileBase}-${stamp}.xlsx`);
  }
}

export function exportWorkbook(fileName: string, sheets: { name: string; rows: (string | number | null)[][] }[]) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.rows), s.name.slice(0, 31));
  XLSX.writeFile(wb, fileName);
}

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
