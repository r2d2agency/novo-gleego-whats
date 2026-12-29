import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export interface PdfTable {
  title: string;
  head: string[];
  rows: Array<Array<string | number>>;
  total: Array<string | number>;
}

/** Resumo do mês em A4 deitado, para enviar ou imprimir. A lista de conferência fica na planilha. */
export function saveMonthlyReportPdf({ monthName, tables, note, fileName }: {
  monthName: string; tables: PdfTable[]; note: string; fileName: string;
}) {
  const doc = new jsPDF({ orientation: "landscape" });
  const margin = 14;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFontSize(16).setFont("helvetica", "bold").text("Relatório de Produtividade", margin, 18);
  doc.setFontSize(11).setFont("helvetica", "normal").setTextColor(90)
    .text(monthName.charAt(0).toUpperCase() + monthName.slice(1), margin, 25);

  let y = 35;
  for (const t of tables) {
    // Título nunca fica sozinho no fim da página
    if (y > pageHeight - 50) { doc.addPage(); y = 20; }
    doc.setFontSize(12).setFont("helvetica", "bold").setTextColor(20).text(t.title, margin, y);
    autoTable(doc, {
      startY: y + 3,
      margin: { left: margin, right: margin, bottom: 16 },
      head: [t.head],
      body: t.rows,
      foot: [t.total],
      showFoot: "lastPage",
      rowPageBreak: "avoid",
      styles: { fontSize: 9, cellPadding: 2.2, halign: "right", valign: "middle" },
      headStyles: { fillColor: [37, 99, 235], textColor: 255 },
      footStyles: { fillColor: [235, 238, 243], textColor: 20 },
      columnStyles: { 0: { halign: "left", cellWidth: 55 } },
      didParseCell: (cell) => { if (cell.column.index === 0) cell.cell.styles.halign = "left"; },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;
  }

  const pages = doc.getNumberOfPages();
  const generated = `Gerado em ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}`;
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8).setFont("helvetica", "normal").setTextColor(110);
    doc.text(note, margin, pageHeight - 8);
    doc.text(`${generated} · Página ${p} de ${pages}`, pageWidth - margin, pageHeight - 8, { align: "right" });
  }
  doc.save(fileName);
}
