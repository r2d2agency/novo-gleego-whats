/** Lê a planilha num worker (não trava a tela) */
export function readSpreadsheet(file: File): Promise<{ headers: string[]; rows: string[][] }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../workers/spreadsheet.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      worker.terminate();
      if (e.data?.ok) resolve({ headers: e.data.headers, rows: e.data.rows });
      else reject(new Error(e.data?.error || "Erro ao ler a planilha"));
    };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || "Erro ao ler a planilha")); };
    file.arrayBuffer().then((buf) => worker.postMessage(buf, [buf]), reject);
  });
}
