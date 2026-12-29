/** CNPJ com 14 números. A planilha costuma comer os zeros da frente: devolve se o dígito verificador bater. Igual ao backend (crm-company-import.js) */
export function normalizeCnpj(v: string | null | undefined): string {
  const d = String(v || "").replace(/\D/g, "");
  if (d.length === 14) return /^(\d)\1+$/.test(d) ? "" : d;
  if (d.length !== 12 && d.length !== 13) return "";
  const full = d.padStart(14, "0");
  const check = (n: number) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(full[i]) * (((n - 1 - i) % 8) + 2);
    return sum % 11 < 2 ? 0 : 11 - (sum % 11);
  };
  return check(12) === Number(full[12]) && check(13) === Number(full[13]) ? full : "";
}
