// ============================================
// IMPORTAÇÃO DE EMPRESAS (com segmento e sem duplicar)
// ============================================

import { query } from '../db.js';

// Limites das colunas de crm_companies
const FIELDS = { name: 255, cnpj: 20, email: 255, phone: 50, website: 500, address: 5000, city: 100, state: 50, notes: 10000 };

const digits = (v) => String(v || '').replace(/\D/g, '');

/** Igual ao segmentKey do frontend (src/lib/segment-match.ts): ignora acento, caixa, pontuação e plural em "s". */
export function segmentKey(name) {
  return String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' e ')
    .replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)).join(' ');
}

const nameKey = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const conflicts = (a, b) => Boolean(a && b && a !== b);

/**
 * Mesma empresa: mesmo CNPJ; se falta CNPJ em um dos lados, mesmo nome sem
 * telefone nem cidade diferentes (filiais com o mesmo nome continuam separadas).
 */
function findExisting(index, row) {
  const cnpj = digits(row.cnpj);
  if (cnpj && index.byCnpj.has(cnpj)) return index.byCnpj.get(cnpj);
  return (index.byName.get(nameKey(row.name)) || []).find((c) =>
    !(cnpj && digits(c.cnpj))
    && !conflicts(digits(c.phone).slice(-8), digits(row.phone).slice(-8))
    && !conflicts(nameKey(c.city), nameKey(row.city)));
}

function addToIndex(index, company) {
  const cnpj = digits(company.cnpj);
  if (cnpj && !index.byCnpj.has(cnpj)) index.byCnpj.set(cnpj, company);
  const key = nameKey(company.name);
  if (key) index.byName.set(key, [...(index.byName.get(key) || []), company]);
}

/**
 * companies: campos de FIELDS + segment_id (existente) ou segment_name (a cadastrar).
 * updateExisting: completa só os campos vazios da empresa já cadastrada, em vez de duplicar.
 * Lança erro com .status quando nada pode ser importado.
 */
export async function importCompanies({ companies, updateExisting, canCreateSegments, organizationId, userId }) {
  const segments = (await query(
    `SELECT id, name FROM crm_segments WHERE is_global = true OR organization_id = $1
      ORDER BY is_active DESC, is_global DESC, created_at`,
    [organizationId]
  )).rows;
  const segmentIds = new Set(segments.map((s) => s.id));
  const segmentByKey = new Map();
  for (const s of segments) if (!segmentByKey.has(segmentKey(s.name))) segmentByKey.set(segmentKey(s.name), s.id);

  const missing = new Map();
  for (const c of companies) {
    const name = typeof c?.segment_name === 'string' ? c.segment_name.trim().slice(0, 100) : '';
    const key = segmentKey(name);
    if (!c?.segment_id && key && !segmentByKey.has(key) && !missing.has(key)) missing.set(key, name);
  }
  if (missing.size && !canCreateSegments) {
    throw Object.assign(new Error('Só proprietário, admin ou gerente pode cadastrar segmentos novos'), { status: 403 });
  }
  for (const [key, name] of missing) {
    const created = await query(
      `INSERT INTO crm_segments (organization_id, name, color) VALUES ($1, $2, '#6366f1') RETURNING id`,
      [organizationId, name]
    );
    segmentByKey.set(key, created.rows[0].id);
  }

  const index = { byCnpj: new Map(), byName: new Map() };
  if (updateExisting) {
    const current = await query(
      `SELECT id, name, cnpj, phone, city FROM crm_companies WHERE organization_id = $1 ORDER BY created_at`,
      [organizationId]
    );
    current.rows.forEach((c) => addToIndex(index, c));
  }

  const result = { imported: 0, updated: 0, failed: 0, segments_created: missing.size };
  const columns = Object.keys(FIELDS);
  for (const raw of companies) {
    try {
      const row = {};
      for (const f of columns) row[f] = raw[f] == null ? null : String(raw[f]).trim().slice(0, FIELDS[f]) || null;
      if (!row.name) throw new Error('empresa sem nome');
      const segmentId = raw.segment_id
        ? (segmentIds.has(raw.segment_id) ? raw.segment_id : null)
        : segmentByKey.get(segmentKey(raw.segment_name)) || null;

      const existing = updateExisting && findExisting(index, row);
      const values = columns.map((f) => row[f]);
      if (existing) {
        // Só preenche o que está vazio: nunca sobrescreve o que já foi cadastrado
        await query(
          `UPDATE crm_companies
              SET ${columns.slice(1).map((f, i) => `${f} = COALESCE(NULLIF(${f}, ''), $${i + 1})`).join(', ')},
                  segment_id = COALESCE(segment_id, $${columns.length}), updated_at = NOW()
            WHERE id = $${columns.length + 1}`,
          [...values.slice(1), segmentId, existing.id]
        );
        for (const f of ['cnpj', 'phone', 'city']) existing[f] = existing[f] || row[f];
        if (digits(row.cnpj)) index.byCnpj.set(digits(row.cnpj), existing);
        result.updated++;
        continue;
      }
      const created = await query(
        `INSERT INTO crm_companies (${columns.join(', ')}, segment_id, organization_id, created_by)
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}, $${columns.length + 1}, $${columns.length + 2}, $${columns.length + 3})
         RETURNING id, name, cnpj, phone, city`,
        [...values, segmentId, organizationId, userId]
      );
      if (updateExisting) addToIndex(index, created.rows[0]);
      result.imported++;
    } catch (err) {
      console.error('Error importing company:', err.message);
      result.failed++;
    }
  }
  return result;
}
