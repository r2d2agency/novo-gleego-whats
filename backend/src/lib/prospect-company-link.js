import { query } from '../db.js';

const digits = (expr) => `regexp_replace(COALESCE(${expr}, ''), '[^0-9]', '', 'g')`;
// Telefone para comparar: sem o 55 e sem o nono dígito (DDD + 8 últimos números)
const phoneKey = (expr) => `(SELECT CASE WHEN length(n) IN (10, 11) THEN left(n, 2) || right(n, 8) ELSE '' END
  FROM (SELECT CASE WHEN length(${digits(expr)}) IN (12, 13) AND left(${digits(expr)}, 2) = '55'
                    THEN substring(${digits(expr)} from 3) ELSE ${digits(expr)} END AS n) x)`;

/**
 * Empresa cadastrada ou importada com CNPJ: liga na hora os contatos da Carteira
 * que têm o mesmo CNPJ e ainda não têm empresa.
 */
export async function linkContactsByCnpj(orgId, cnpjs) {
  const list = [...new Set((cnpjs || []).map((c) => String(c || '').replace(/\D/g, '')).filter((c) => c.length === 14))];
  if (!list.length) return;
  await query(
    `UPDATE crm_prospects p SET company_id = c.id
       FROM (SELECT DISTINCT ON (${digits('cnpj')}) ${digits('cnpj')} AS key, id
               FROM crm_companies WHERE organization_id = $1 AND ${digits('cnpj')} = ANY($2::text[])
              ORDER BY ${digits('cnpj')}, created_at) c
      WHERE p.organization_id = $1 AND p.company_id IS NULL AND p.cnpj = c.key`,
    [orgId, list]
  );
}

/**
 * Liga contatos da Carteira à empresa cadastrada, para a ligação feita na
 * Carteira aparecer em CRM > Empresas. Usa, nesta ordem: CNPJ, telefone e nome
 * da empresa. Telefone e nome só valem se apontarem para uma única empresa e
 * os CNPJs não forem diferentes. Nunca troca uma empresa já ligada.
 */
export async function linkContactsToCompanies(orgId, { prospectId = null, companyId = null } = {}) {
  await query(
    `WITH comp AS (
       SELECT id, ${digits('cnpj')} AS cnpj, ${phoneKey('phone')} AS pk, name, razao_social, nome_fantasia
         FROM crm_companies
        WHERE organization_id = $1 AND lower(btrim(name)) <> 'sem empresa'
     ),
     phones AS (
       SELECT pk, MIN(id::text)::uuid AS id FROM comp WHERE pk <> '' GROUP BY pk HAVING COUNT(*) = 1
     ),
     names AS (
       SELECT n, MIN(id::text)::uuid AS id
         FROM (SELECT DISTINCT c.id, lower(btrim(v.n)) AS n FROM comp c
                CROSS JOIN LATERAL (VALUES (c.name::text), (c.razao_social::text), (c.nome_fantasia::text)) v(n)
                WHERE length(btrim(v.n)) >= 4) x
        GROUP BY n HAVING COUNT(*) = 1
     ),
     cnpjs AS (
       SELECT cnpj, MIN(id::text)::uuid AS id FROM comp WHERE cnpj <> '' GROUP BY cnpj
     ),
     pend AS (
       SELECT id, COALESCE(cnpj, '') AS cnpj, ${phoneKey('phone')} AS pk,
              lower(btrim(COALESCE(NULLIF(btrim(company_name), ''), CASE WHEN is_company THEN name END))) AS n
         FROM crm_prospects
        WHERE organization_id = $1 AND company_id IS NULL AND ($2::uuid IS NULL OR id = $2::uuid)
     ),
     pick AS (
       SELECT pend.id AS prospect_id, pend.cnpj, COALESCE(cj.id, ph.id, nm.id) AS company_id
         FROM pend
         LEFT JOIN cnpjs cj ON cj.cnpj = pend.cnpj AND pend.cnpj <> ''
         LEFT JOIN phones ph ON ph.pk = pend.pk AND pend.pk <> ''
         LEFT JOIN names nm ON nm.n = pend.n
     )
     UPDATE crm_prospects p SET company_id = pick.company_id
       FROM pick JOIN comp ON comp.id = pick.company_id
      WHERE p.id = pick.prospect_id
        AND (pick.cnpj = '' OR comp.cnpj = '' OR pick.cnpj = comp.cnpj)
        AND ($3::uuid IS NULL OR comp.id = $3::uuid)`,
    [orgId, prospectId, companyId]
  );
}
