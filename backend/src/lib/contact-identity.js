// Identidade do contato pelo telefone: acha o contato que já existe (com/sem 55, com/sem o
// 9º dígito, com máscara) em vez de criar outro, e troca o número sem perder o histórico.
import { pool, query } from '../db.js';
import { phoneVariants } from './crm-conversation.js';
import { conversationIdColumns, mergeGroup, phoneKey } from './merge-phone-duplicates.js';

/** Formas do mesmo número, sem confundir um fixo com o celular parecido. */
export function samePhoneVariants(phone) {
  const key = phoneKey(phone);
  return phoneVariants(phone).filter((v) => !key || phoneKey(v) === key);
}

/** Só dígitos, com 55 quando vier DDD + número. Null se não parece um telefone. */
export function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return digits.length <= 11 ? `55${digits}` : digits;
}

// Listas de contato que pertencem à organização $1
const ORG_CONTACTS = `
  FROM contacts c
  JOIN contact_lists cl ON cl.id = c.list_id
  LEFT JOIN connections conn ON conn.id = cl.connection_id
 WHERE (cl.organization_id = $1 OR conn.organization_id = $1
        OR (cl.organization_id IS NULL AND conn.organization_id IS NULL
            AND cl.user_id IN (SELECT user_id FROM organization_members WHERE organization_id = $1)))
   AND regexp_replace(c.phone, '[^0-9]', '', 'g') = ANY($2::text[])`;

/** Contato da organização com este número; prefere o que já está em alguma negociação. */
export async function findOrgContact(organizationId, phone) {
  const variants = samePhoneVariants(phone);
  if (!variants.length) return null;
  const r = await query(
    `SELECT c.id, c.name, c.phone ${ORG_CONTACTS}
      ORDER BY EXISTS (SELECT 1 FROM crm_deal_contacts dc WHERE dc.contact_id = c.id) DESC, c.created_at ASC
      LIMIT 1`,
    [organizationId, variants]
  );
  return r.rows[0] || null;
}

/** Lista "CRM Contacts" da organização, criada na primeira vez. */
export async function ensureCrmContactList(organizationId, userId) {
  const found = await query(
    `SELECT cl.id FROM contact_lists cl
      WHERE cl.name = 'CRM Contacts'
        AND (cl.organization_id = $1
             OR (cl.organization_id IS NULL
                 AND cl.user_id IN (SELECT user_id FROM organization_members WHERE organization_id = $1)))
      ORDER BY cl.created_at ASC LIMIT 1`,
    [organizationId]
  );
  if (found.rows[0]) return found.rows[0].id;
  const created = await query(
    `INSERT INTO contact_lists (organization_id, user_id, name)
     VALUES ($1, COALESCE($2::uuid, (SELECT user_id FROM organization_members WHERE organization_id = $1
                                      ORDER BY (role = 'owner') DESC, created_at ASC LIMIT 1)), 'CRM Contacts')
     RETURNING id`,
    [organizationId, userId || null]
  );
  return created.rows[0].id;
}

/** Reaproveita o contato com este número ou cria um na lista do CRM. */
export async function findOrCreateOrgContact(organizationId, userId, { name, phone, city = null, state = null }) {
  const existing = await findOrgContact(organizationId, phone);
  if (existing) return { ...existing, reused: true };
  const listId = await ensureCrmContactList(organizationId, userId);
  const r = await query(
    `INSERT INTO contacts (list_id, name, phone, city, state) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, phone`,
    [listId, name || phone, phone, city, state]
  );
  return { ...r.rows[0], reused: false };
}

/** Número como já está salvo na agenda da conexão, para o cadastro não virar um segundo contato. */
export async function agendaPhone(connectionId, phone) {
  const r = await query(
    `SELECT phone FROM chat_contacts WHERE connection_id = $1 AND phone = ANY($2::text[])
      ORDER BY (phone = $3) DESC, COALESCE(is_deleted, false) ASC, created_at ASC LIMIT 1`,
    [connectionId, [...samePhoneVariants(phone), String(phone)], String(phone)]
  );
  return r.rows[0]?.phone || phone;
}

/**
 * O contato trocou de número: leva para o novo as conversas, a agenda, os contatos das
 * negociações, a Carteira e os envios pendentes. Se já existir conversa com o número novo na
 * mesma conexão, junta as duas. Nada é apagado.
 */
export async function moveOrgPhone(organizationId, oldPhone, newPhone, { userId = null } = {}) {
  const to = normalizePhone(newPhone);
  const oldVariants = samePhoneVariants(oldPhone);
  const result = { contacts: 0, conversations: 0, merged: 0 };
  if (!to || !oldVariants.length || phoneKey(oldPhone) === phoneKey(to)) return result;
  const newVariants = samePhoneVariants(to);

  const orgConnections = `SELECT id FROM connections WHERE organization_id = $1
    OR (organization_id IS NULL AND user_id IN (SELECT user_id FROM organization_members WHERE organization_id = $1))`;
  const byPhone = async (variants) => (await query(
    `SELECT id, connection_id, contact_name, contact_phone, assigned_to FROM conversations
      WHERE connection_id IN (${orgConnections})
        AND COALESCE(is_group, false) = false
        AND COALESCE(remote_jid, '') NOT LIKE '%@g.us'
        AND COALESCE(remote_jid, '') NOT LIKE '%#merged:%'
        AND (contact_phone = ANY($2::text[]) OR remote_jid = ANY($3::text[]))
      ORDER BY last_message_at DESC NULLS LAST`,
    [organizationId, variants, variants.flatMap((v) => [`${v}@s.whatsapp.net`, `${v}@c.us`])]
  )).rows;

  // 1. Conversas: em cada conexão sobra uma só, já no número novo
  const already = await byPhone(newVariants);
  const old = await byPhone(oldVariants);
  const tables = old.length ? await conversationIdColumns() : [];
  for (const connectionId of new Set(old.map((c) => c.connection_id))) {
    const olds = old.filter((c) => c.connection_id === connectionId);
    const target = already.find((c) => c.connection_id === connectionId);
    const keep = target || olds[0];
    const merge = olds.filter((c) => c.id !== keep.id);
    if (merge.length) {
      await mergeGroup({ keep, merge }, tables);
      result.merged += merge.length;
    }
    if (target) {
      const nameIsNumber = !target.contact_name || !/\p{L}/u.test(target.contact_name);
      await query(
        `UPDATE conversations SET assigned_to = COALESCE(assigned_to, $2), contact_name = COALESCE($3, contact_name) WHERE id = $1`,
        [keep.id, olds[0].assigned_to, nameIsNumber ? olds[0].contact_name : null]
      );
    } else {
      await query(
        `UPDATE conversations SET contact_phone = $2, remote_jid = $3, updated_at = NOW() WHERE id = $1`,
        [keep.id, to, `${to}@s.whatsapp.net`]
      );
    }
    result.conversations += 1;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 2. Agenda do chat: um cadastro por conexão
    const agenda = await client.query(
      `SELECT id, connection_id, name FROM chat_contacts
        WHERE connection_id IN (${orgConnections}) AND phone = ANY($2::text[]) AND COALESCE(is_deleted, false) = false`,
      [organizationId, oldVariants]
    );
    for (const row of agenda.rows) {
      const other = await client.query(
        `SELECT id, is_deleted FROM chat_contacts WHERE connection_id = $1 AND phone = ANY($2::text[])
          ORDER BY COALESCE(is_deleted, false) ASC LIMIT 1`,
        [row.connection_id, newVariants]
      );
      if (!other.rows[0]) {
        await client.query(`UPDATE chat_contacts SET phone = $2, jid = $3, updated_at = NOW() WHERE id = $1`,
          [row.id, to, `${to}@s.whatsapp.net`]);
        continue;
      }
      await client.query(
        `UPDATE chat_contacts SET name = CASE WHEN COALESCE(is_deleted, false) OR name !~ '[[:alpha:]]' THEN $2 ELSE name END,
                is_deleted = false, deleted_at = NULL, updated_at = NOW() WHERE id = $1`,
        [other.rows[0].id, row.name]
      );
      await client.query(
        `INSERT INTO contact_tag_links (contact_id, tag_id) SELECT $1, tag_id FROM contact_tag_links WHERE contact_id = $2
         ON CONFLICT (contact_id, tag_id) DO NOTHING`,
        [other.rows[0].id, row.id]
      );
      await client.query(`UPDATE chat_contacts SET is_deleted = true, deleted_at = NOW(), updated_at = NOW() WHERE id = $1`, [row.id]);
    }

    // 3. Contatos das listas e das negociações, com o registro no histórico do card
    const contacts = await client.query(`SELECT c.id ${ORG_CONTACTS}`, [organizationId, oldVariants]);
    const ids = contacts.rows.map((r) => r.id);
    result.contacts = ids.length;
    if (ids.length) {
      await client.query(`UPDATE contacts SET phone = $2, jid = NULL WHERE id = ANY($1::uuid[])`, [ids, to]);
      await client.query(`UPDATE campaign_messages SET phone = $2 WHERE contact_id = ANY($1::uuid[]) AND status = 'pending'`, [ids, to]);
      await client.query(
        `INSERT INTO crm_deal_history (deal_id, user_id, action, from_value, to_value)
         SELECT DISTINCT dc.deal_id, $2::uuid, 'contact_phone_changed', $3::text, $4::text
           FROM crm_deal_contacts dc WHERE dc.contact_id = ANY($1::uuid[])`,
        [ids, userId, String(oldPhone).replace(/\D/g, ''), to]
      );
    }

    // 4. Carteira: só onde o número novo ainda não está na mesma carteira
    await client.query(
      `UPDATE crm_prospects p SET phone = $3, updated_at = NOW()
        WHERE p.id IN (SELECT DISTINCT ON (x.carteira_id) x.id FROM crm_prospects x
                        WHERE x.organization_id = $1 AND regexp_replace(x.phone, '[^0-9]', '', 'g') = ANY($2::text[])
                        ORDER BY x.carteira_id, x.created_at ASC)
          AND NOT EXISTS (SELECT 1 FROM crm_prospects y
                           WHERE y.organization_id = $1 AND y.id <> p.id
                             AND y.carteira_id IS NOT DISTINCT FROM p.carteira_id
                             AND regexp_replace(y.phone, '[^0-9]', '', 'g') = ANY($4::text[]))`,
      [organizationId, oldVariants, to, newVariants]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return result;
}
