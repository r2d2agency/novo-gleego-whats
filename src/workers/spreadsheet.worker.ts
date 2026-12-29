/// <reference lib="webworker" />
// Lê a planilha fora da tela principal: planilhas com centenas de milhares de linhas
// não travam a página enquanto são abertas.
import * as XLSX from "xlsx";

self.onmessage = (e: MessageEvent<ArrayBuffer>) => {
  try {
    const workbook = XLSX.read(new Uint8Array(e.data), { type: "array", dense: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    // CNPJ e telefone gravados como número viram "1,23E+13" no texto da célula: usa o número inteiro
    const grid = ((sheet as { "!data"?: XLSX.CellObject[][] })["!data"] || sheet) as XLSX.CellObject[][];
    if (Array.isArray(grid)) {
      for (const line of grid) for (const cell of line || []) {
        if (cell?.t === "n" && Number.isSafeInteger(cell.v) && /e\+/i.test(cell.w || "")) cell.w = String(cell.v);
      }
    }
    const data = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, blankrows: false, defval: "" });
    const headers = (data[0] || []).map((h) => String(h ?? "").trim());
    const rows = data.slice(1)
      .map((r) => headers.map((_, i) => String(r[i] ?? "").trim()))
      .filter((r) => r.some(Boolean));
    self.postMessage({ ok: true, headers, rows });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : "Erro ao ler a planilha" });
  }
};
