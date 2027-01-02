import express from 'express';
import { query } from '../db.js';
import { authenticate } from '../middleware/auth.js';
import { logInfo, logError } from '../logger.js';
import { agendaPhone, findOrCreateOrgContact, samePhoneVariants } from '../lib/contact-identity.js';
import { onDealStageChanged } from '../crm-automation-scheduler.js';
import { emitLeadEvent } from '../lib/event-bus.js';
import { executeFlow } from '../lib/flow-executor.js';
import * as whatsappProvider from '../lib/whatsapp-provider.js';
import { NEXT_AT, NOT_LEAD_YET, messageProblem, normalizeOnFinish, recoveryToSave, sendFormMessage, sendRecovery } from '../lib/form-recovery.js';
import { YES_NO, cleanEndings, cleanLogic, findEnding, keepPathAnswers, optionalKeys, visibleFields } from '../lib/form-logic.js';

const router = express.Router();
const VALID_DISPLAY_MODES = ['chat', 'typeform', 'standard', 'survey'];
const VALID_FIELD_TYPES = ['text', 'phone', 'whatsapp', 'email', 'select', 'textarea', 'rating_stars', 'cpf', 'cnpj', 'yes_no'];

// Self-healing for newer external form features on partial deployments.
(async () => {
  const ddl = [
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS button_text_color VARCHAR(20) DEFAULT '#ffffff'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS field_background_color VARCHAR(20) DEFAULT '#ffffff'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS field_border_color VARCHAR(20) DEFAULT '#d1d5db'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS field_text_color VARCHAR(20) DEFAULT '#111827'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS label_color VARCHAR(20) DEFAULT '#374151'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS lead_target VARCHAR(20) DEFAULT 'prospect'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS crm_funnel_id UUID REFERENCES crm_funnels(id) ON DELETE SET NULL`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS use_round_robin BOOLEAN DEFAULT false`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS round_robin_user_ids UUID[] DEFAULT '{}'::uuid[]`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS round_robin_last_index INTEGER DEFAULT -1`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS referral_enabled BOOLEAN DEFAULT false`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS referral_message TEXT`,
    `CREATE TABLE IF NOT EXISTS external_form_referrals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      submission_id UUID NOT NULL REFERENCES external_form_submissions(id) ON DELETE CASCADE,
      form_id UUID NOT NULL REFERENCES external_forms(id) ON DELETE CASCADE,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(50) NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_external_form_referrals_submission ON external_form_referrals(submission_id)`,
    `CREATE INDEX IF NOT EXISTS idx_external_form_referrals_form ON external_form_referrals(form_id)`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS deal_id UUID REFERENCES crm_deals(id) ON DELETE SET NULL`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS routing_error TEXT`,
    // findOrCreateCrmContact() below writes city/state onto "contacts" (the
    // campaign contact-list table) when linking a form lead to a CRM deal.
    `ALTER TABLE contacts ADD COLUMN IF NOT EXISTS city VARCHAR(100)`,
    `ALTER TABLE contacts ADD COLUMN IF NOT EXISTS state VARCHAR(50)`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS redirect_delay_seconds INTEGER DEFAULT 3`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS fb_pixel_id VARCHAR(50)`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS google_ads_conversion_id VARCHAR(50)`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS google_ads_conversion_label VARCHAR(100)`,
    // Maps {user_id: flow_id} -- an optional per-seller welcome flow for the
    // round robin. Kept as a separate additive column instead of changing
    // round_robin_user_ids (a native UUID[]) to avoid rewriting
    // resolveRoundRobinOwnerId()'s array_position()-based SQL.
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS round_robin_user_flows JSONB DEFAULT '{}'::jsonb`,
    // Template for the CRM deal's title, e.g. "{name} - {city}". {key} can be
    // any standard extracted field (name/phone/email/city/state) or a raw
    // form field_key. Falls back to name/phone when empty.
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS deal_title_template VARCHAR(255)`,
    // Etapa em que o card nasce (vazio = primeira etapa do funil) e
    // responsável fixo quando não há rodízio (vazio = quem criou o formulário).
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS crm_stage_id UUID REFERENCES crm_stages(id) ON DELETE SET NULL`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL`,
    // Caminhos: condições por pergunta e finais por resposta (lib/form-logic.js)
    `ALTER TABLE external_form_fields ADD COLUMN IF NOT EXISTS logic JSONB DEFAULT '{}'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS endings JSONB DEFAULT '[]'`,
    // Cadastro incompleto
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS save_partial BOOLEAN DEFAULT false`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS is_partial BOOLEAN DEFAULT false`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS partial_token VARCHAR(64)`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS recovery JSONB DEFAULT '{}'`,
    `ALTER TABLE external_forms ADD COLUMN IF NOT EXISTS on_finish JSONB`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS finish_error TEXT`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS recovery_step INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS recovery_at TIMESTAMPTZ`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS recovery_status VARCHAR(20)`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS recovery_error TEXT`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS recovery_conversation_id UUID`,
    `ALTER TABLE external_form_submissions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_external_form_submissions_token ON external_form_submissions(partial_token)`,
    `CREATE INDEX IF NOT EXISTS idx_external_form_submissions_partial ON external_form_submissions(form_id, updated_at) WHERE is_partial`,
    `CREATE INDEX IF NOT EXISTS idx_external_form_submissions_form_phone ON external_form_submissions(form_id, phone)`,
  ];

  for (const statement of ddl) {
    try {
      await query(statement);
    } catch (error) {
      logError('external_forms.self_heal_failed', error, { statement });
    }
  }
})();

// Helper: Get user's organization
// Same priority order as crm.js's getUserOrg (owner > admin > other, oldest
// membership as tiebreaker). Must match across files: a user in more than
// one organization needs the same "home" org resolved everywhere, or a form
// can end up created under a different org than the one they see in the CRM.
async function getUserOrg(userId) {
  const result = await query(
    `SELECT om.organization_id, om.role
     FROM organization_members om
     WHERE om.user_id = $1
     ORDER BY (CASE WHEN om.role = 'owner' THEN 0 WHEN om.role = 'admin' THEN 1 ELSE 2 END), om.created_at ASC
     LIMIT 1`,
    [userId]
  );
  return result.rows[0];
}

// Every organization the user belongs to. Used to look up/edit/delete a
// specific form by id without depending on which single org getUserOrg
// happens to guess as "primary" -- a user in more than one org must still be
// able to reach a form that lives in any of them.
async function getUserOrgIds(userId) {
  const result = await query(
    `SELECT organization_id FROM organization_members WHERE user_id = $1`,
    [userId]
  );
  return result.rows.map((r) => r.organization_id);
}

// Helper: Generate unique slug
async function generateSlug(orgId, baseName) {
  const base = baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  
  let slug = base;
  let counter = 1;
  
  while (true) {
    const existing = await query(
      `SELECT id FROM external_forms WHERE organization_id = $1 AND slug = $2`,
      [orgId, slug]
    );
    if (existing.rows.length === 0) break;
    slug = `${base}-${counter++}`;
  }
  
  return slug;
}

function normalizeFieldType(value) {
  return VALID_FIELD_TYPES.includes(value) ? value : 'text';
}

function normalizeDisplayMode(value) {
  return VALID_DISPLAY_MODES.includes(value) ? value : 'typeform';
}

function normalizeLeadTarget(value) {
  return value === 'crm' ? 'crm' : 'prospect';
}

// Resolves a CRM deal title from an admin-configured template like
// "{name} - {city}", where {key} pulls from the submission's extracted
// standard fields (name/phone/email/city/state) or any raw form field_key.
// Falls back to null (caller decides the default) if there's no template or
// it resolves to nothing usable.
function resolveDealTitle(template, values) {
  if (!template || !String(template).trim()) return null;
  const resolved = String(template).replace(/\{(\w+)\}/g, (match, key) => {
    const val = values?.[key];
    return val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : '';
  }).replace(/\s+/g, ' ').trim();
  return resolved || null;
}

function mapExternalFieldTypeToCrm(fieldType) {
  switch (String(fieldType || '').toLowerCase()) {
    case 'select':
    case 'yes_no':
      return 'select';
    case 'rating_stars':
      return 'number';
    default:
      return 'text';
  }
}

// JSONB precisa de texto JSON: o pg transforma array JS em array do Postgres
function optionsToSave(field) {
  if (field.field_type === 'yes_no') return JSON.stringify(YES_NO);
  return field.options ? JSON.stringify(field.options) : null;
}

function normalizeFieldOptions(options) {
  if (!options) return null;
  if (Array.isArray(options)) {
    const cleaned = options.map((option) => String(option || '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof options === 'string') {
    try {
      return normalizeFieldOptions(JSON.parse(options));
    } catch {
      const cleaned = options.split('\n').map((option) => option.trim()).filter(Boolean);
      return cleaned.length > 0 ? cleaned : null;
    }
  }
  return null;
}

async function ensureCrmDealCustomFieldsForExternalForm(organizationId, fields = []) {
  // Pergunta que só aparece em um caminho não pode travar o card de quem foi pelo outro
  const optional = optionalKeys(Array.isArray(fields) ? fields : []);
  const validFields = (Array.isArray(fields) ? fields : [])
    .filter((field) => field?.field_key && field?.field_label)
    .map((field, index) => ({
      field_name: String(field.field_key),
      field_label: String(field.field_label),
      field_type: mapExternalFieldTypeToCrm(field.field_type),
      options: normalizeFieldOptions(field.options),
      position: Number.isFinite(Number(field.position)) ? Number(field.position) : index,
      is_required: !!field.is_required && !optional.has(field.field_key),
    }));

  if (validFields.length === 0) return;

  const existingResult = await query(
    `SELECT id, field_name
     FROM crm_custom_fields
     WHERE organization_id = $1
       AND entity_type = 'deal'
       AND field_name = ANY($2)`,
    [organizationId, validFields.map((field) => field.field_name)]
  );

  const existingByName = new Map(existingResult.rows.map((row) => [row.field_name, row.id]));

  for (const field of validFields) {
    const existingId = existingByName.get(field.field_name);

    if (existingId) {
      await query(
        `UPDATE crm_custom_fields
         SET field_label = $1,
             field_type = $2,
             options = $3,
             is_required = $4,
             is_active = true,
             position = $5,
             updated_at = NOW()
         WHERE id = $6`,
        [
          field.field_label,
          field.field_type,
          field.options ? JSON.stringify(field.options) : null,
          field.is_required,
          field.position,
          existingId,
        ]
      );
      continue;
    }

    await query(
      `INSERT INTO crm_custom_fields (
        organization_id, entity_type, field_name, field_label, field_type, options, is_required, is_active, position
      ) VALUES ($1, 'deal', $2, $3, $4, $5, $6, true, $7)`,
      [
        organizationId,
        field.field_name,
        field.field_label,
        field.field_type,
        field.options ? JSON.stringify(field.options) : null,
        field.is_required,
        field.position,
      ]
    );
  }
}

function normalizeUuidArray(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || '').trim())
    .filter((item) => /^[0-9a-fA-F-]{36}$/.test(item));
}

function isValidBrazilianPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return false;
  const national = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (national.length < 10 || national.length > 11) return false;
  const ddd = national.slice(0, 2);
  return /^[1-9][1-9]$/.test(ddd);
}

function isValidBrazilianWhatsApp(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return false;
  const national = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (national.length !== 11) return false;
  const ddd = national.slice(0, 2);
  const ninthDigit = national.slice(2, 3);
  return /^[1-9][1-9]$/.test(ddd) && ninthDigit === '9';
}

async function getFirstOrgUserId(organizationId) {
  const result = await query(
    `SELECT user_id
     FROM organization_members
     WHERE organization_id = $1
     ORDER BY created_at ASC NULLS LAST
     LIMIT 1`,
    [organizationId]
  );
  return result.rows[0]?.user_id || null;
}

async function ensureDefaultCompanyId(organizationId, createdByUserId) {
  const existing = await query(
    `SELECT id
     FROM crm_companies
     WHERE organization_id = $1 AND name = 'Sem empresa'
     ORDER BY created_at ASC
     LIMIT 1`,
    [organizationId]
  );

  if (existing.rows[0]?.id) return existing.rows[0].id;

  const fallbackUserId = createdByUserId || await getFirstOrgUserId(organizationId);
  const created = await query(
    `INSERT INTO crm_companies (organization_id, name, created_by)
     VALUES ($1, 'Sem empresa', $2)
     RETURNING id`,
    [organizationId, fallbackUserId]
  );
  return created.rows[0].id;
}

async function findOrCreateCrmContact(organizationId, createdByUserId, name, phone, city, state) {
  const contact = await findOrCreateOrgContact(organizationId, createdByUserId, { name, phone, city: city || null, state: state || null });
  return contact.id;
}

/** Responsável fixo escolhido no formulário, se ainda for membro ativo da organização. */
async function resolveFixedOwnerId(form) {
  if (!form.owner_user_id) return null;
  const member = await query(
    `SELECT 1 FROM organization_members
      WHERE organization_id = $1 AND user_id = $2 AND COALESCE(is_active, true) = true`,
    [form.organization_id, form.owner_user_id]
  );
  return member.rows.length ? form.owner_user_id : null;
}

async function resolveRoundRobinOwnerId(form) {
  const userIds = normalizeUuidArray(form.round_robin_user_ids);
  if (!form.use_round_robin || userIds.length === 0) return form.created_by || null;

  const availableUsers = await query(
    `SELECT u.id
     FROM users u
     JOIN organization_members om ON om.user_id = u.id
     WHERE om.organization_id = $1
       AND u.id = ANY($2::uuid[])
       AND COALESCE(om.is_active, true) = true
     ORDER BY array_position($2::uuid[], u.id)`,
    [form.organization_id, userIds]
  );

  if (availableUsers.rows.length === 0) {
    return form.created_by || null;
  }

  const lastIndex = Number.isInteger(form.round_robin_last_index) ? form.round_robin_last_index : -1;
  const nextIndex = (lastIndex + 1) % availableUsers.rows.length;
  const selectedUserId = availableUsers.rows[nextIndex].id;

  await query(
    `UPDATE external_forms
     SET round_robin_last_index = $1,
         updated_at = NOW()
     WHERE id = $2`,
    [nextIndex, form.id]
  );

  return selectedUserId;
}

async function resolveDefaultConnectionForUser(organizationId, userId, fallbackConnectionId = null) {
  if (userId) {
    const sellerConnection = await query(
      `SELECT c.*, cm.is_default
         FROM connections c
         JOIN connection_members cm ON cm.connection_id = c.id
        WHERE c.organization_id = $1
          AND cm.user_id = $2
          AND cm.can_send = true
          AND c.status = 'connected'
        ORDER BY cm.is_default DESC, (c.id = $3) DESC, cm.created_at ASC
        LIMIT 1`,
      [organizationId, userId, fallbackConnectionId]
    );

    if (sellerConnection.rows[0]) {
      return sellerConnection.rows[0];
    }
  }

  if (fallbackConnectionId) {
    const fallbackConnection = await query(
      `SELECT *
         FROM connections
        WHERE id = $1
          AND organization_id = $2
          AND status = 'connected'
        LIMIT 1`,
      [fallbackConnectionId, organizationId]
    );

    if (fallbackConnection.rows[0]) {
      return fallbackConnection.rows[0];
    }
  }

  const orgConnection = await query(
    `SELECT *
       FROM connections
      WHERE organization_id = $1
        AND status = 'connected'
      ORDER BY created_at ASC
      LIMIT 1`,
    [organizationId]
  );

  return orgConnection.rows[0] || null;
}

async function ensureConversationForConnection(connectionId, phone, name) {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  const remoteJid = `${cleanPhone}@s.whatsapp.net`;

  await query(
    `INSERT INTO chat_contacts (connection_id, phone, name, created_at, updated_at)
     VALUES ($1, $2, $3, NOW(), NOW())
     ON CONFLICT (connection_id, phone) DO UPDATE SET
       name = COALESCE(NULLIF(EXCLUDED.name, ''), chat_contacts.name),
       updated_at = NOW()`,
    [connectionId, await agendaPhone(connectionId, cleanPhone), name || cleanPhone]
  );

  const existingConversation = await query(
    `SELECT id
       FROM conversations
      WHERE connection_id = $1
        AND COALESCE(is_group, false) = false
        AND (contact_phone = ANY($2::text[]) OR split_part(remote_jid, '@', 1) = ANY($2::text[]))
      ORDER BY last_message_at DESC NULLS LAST
      LIMIT 1`,
    [connectionId, samePhoneVariants(cleanPhone)]
  );

  if (existingConversation.rows[0]?.id) {
    return existingConversation.rows[0].id;
  }

  const createdConversation = await query(
    `INSERT INTO conversations (
      connection_id, remote_jid, contact_name, contact_phone,
      last_message_at, updated_at, attendance_status
    ) VALUES ($1, $2, $3, $4, NOW(), NOW(), 'waiting')
    RETURNING id`,
    [connectionId, remoteJid, name || cleanPhone, cleanPhone]
  );

  return createdConversation.rows[0].id;
}

// ============================================
// AUTHENTICATED ROUTES (Management)
// ============================================

// List forms for organization. Uses every organization the user belongs to
// (not just the "primary" one from getUserOrg) so a form never silently
// disappears from this list just because a user is a member of more than one
// organization and their primary org resolution differs from wherever the
// form was originally created under.
router.get('/', authenticate, async (req, res) => {
  try {
    const orgIdsResult = await query(
      `SELECT organization_id FROM organization_members WHERE user_id = $1`,
      [req.userId]
    );
    const orgIds = orgIdsResult.rows.map((r) => r.organization_id);
    if (orgIds.length === 0) return res.status(403).json({ error: 'No organization' });

    const result = await query(
      `SELECT f.*, u.name as created_by_name,
        (SELECT COUNT(*) FROM external_form_fields WHERE form_id = f.id) as field_count
       FROM external_forms f
       LEFT JOIN users u ON u.id = f.created_by
       WHERE f.organization_id = ANY($1)
       ORDER BY f.created_at DESC`,
      [orgIds]
    );

    res.json(result.rows);
  } catch (error) {
    logError('Error fetching external forms:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get single form with fields
const RECOVERY_STATUS = `CASE
  WHEN NOT COALESCE(s.is_partial, false) THEN 'recovered'
  WHEN s.recovery_status IS NOT NULL THEN s.recovery_status
  WHEN s.recovery_step > 0 THEN 'sent'
  ELSE 'waiting' END`;

// Recuperação de leads: quem começou um formulário e não terminou
router.get('/recovery', authenticate, async (req, res) => {
  try {
    const orgIds = await getUserOrgIds(req.userId);
    if (orgIds.length === 0) return res.status(403).json({ error: 'No organization' });

    const { form_id, status, search } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
    const offset = (Math.max(parseInt(req.query.page, 10) || 1, 1) - 1) * limit;
    const term = String(search || '').trim().slice(0, 100).replace(/[\\%_]/g, '\\$&');
    const digits = term.replace(/\D/g, '');
    const params = [orgIds, form_id || null, term ? `%${term}%` : null, digits.length >= 3 ? `%${digits}%` : null];
    // Incompletos que ainda não são lead, e os que terminaram depois de receber mensagem
    const scope = `s.organization_id = ANY($1)
      AND ($2::uuid IS NULL OR s.form_id = $2::uuid)
      AND ($3::text IS NULL OR s.name ILIKE $3 OR s.email ILIKE $3 OR s.phone LIKE $4)
      AND ((s.is_partial AND (s.recovery_status = 'converted' OR (${NOT_LEAD_YET})))
        OR (NOT COALESCE(s.is_partial, false) AND s.recovery_step > 0))`;

    const [rows, counts] = await Promise.all([
      query(
        `SELECT s.id, s.form_id, s.name, s.phone, s.email, s.data, s.created_at, s.updated_at, s.deal_id, s.prospect_id,
           s.recovery_step, s.recovery_at, s.recovery_error, f.name AS form_name,
           ${RECOVERY_STATUS} AS status, COALESCE(jsonb_array_length(f.recovery->'steps'), 0) AS steps_total,
           CASE WHEN s.is_partial AND s.recovery_status IS NULL AND f.is_active AND f.save_partial AND f.recovery->>'enabled' = 'true'
             AND (s.recovery_step > 0 OR s.updated_at >= (f.recovery->>'since')::timestamptz)
             AND ${NEXT_AT} > NOW() - INTERVAL '72 hours' THEN ${NEXT_AT} END AS next_at
         FROM external_form_submissions s
         JOIN external_forms f ON f.id = s.form_id
         WHERE ${scope} AND ($5::text IS NULL OR ${RECOVERY_STATUS} = $5)
         ORDER BY s.updated_at DESC, s.id LIMIT $6 OFFSET $7`,
        [...params, status || null, limit, offset]
      ),
      query(
        `SELECT ${RECOVERY_STATUS} AS status, COUNT(*)::int AS total
           FROM external_form_submissions s WHERE ${scope} GROUP BY 1`,
        params
      ),
    ]);
    const totals = Object.fromEntries(counts.rows.map((r) => [r.status, r.total]));
    const total = status ? totals[status] || 0 : Object.values(totals).reduce((sum, n) => sum + n, 0);
    res.json({ rows: rows.rows, total, totals });
  } catch (error) {
    logError('Error listing form recovery:', error);
    res.status(500).json({ error: 'Não foi possível carregar a recuperação de leads' });
  }
});

// send: manda a próxima mensagem agora. convert: vira lead no CRM ou na Carteira. discard/restore: para ou volta a tentar.
router.post('/recovery/:id/:action(send|convert|discard|restore)', authenticate, async (req, res) => {
  try {
    const { id, action } = req.params;
    const orgIds = await getUserOrgIds(req.userId);
    const row = (await query(
      `SELECT s.*, f.name AS form_name, f.slug, f.recovery
         FROM external_form_submissions s JOIN external_forms f ON f.id = s.form_id
        WHERE s.id = $1 AND s.organization_id = ANY($2)`,
      [id, orgIds]
    )).rows[0];
    if (!row) return res.status(404).json({ error: 'Cadastro não encontrado' });
    if (!row.is_partial || row.deal_id || row.prospect_id) {
      return res.status(409).json({ error: 'Esta pessoa já terminou o cadastro ou já virou lead. Atualize a tela' });
    }

    if (action === 'send') {
      const result = await sendRecovery(row);
      return result.ok ? res.json({ success: true }) : res.status(400).json({ error: result.error });
    }
    if (action !== 'convert') {
      await query(
        `UPDATE external_form_submissions SET recovery_status = $2, recovery_error = NULL WHERE id = $1 AND is_partial`,
        [id, action === 'discard' ? 'discarded' : null]
      );
      return res.json({ success: true });
    }

    // Reserva: dois cliques não criam dois cards
    const claimed = await query(
      `UPDATE external_form_submissions SET recovery_status = 'converted', routing_error = NULL
        WHERE id = $1 AND is_partial AND recovery_status IS DISTINCT FROM 'converted' RETURNING id`,
      [id]
    );
    if (claimed.rows.length === 0) return res.status(409).json({ error: 'Este cadastro já está indo para o CRM' });
    const form = (await query('SELECT * FROM external_forms WHERE id = $1', [row.form_id])).rows[0];
    const fields = (await query('SELECT * FROM external_form_fields WHERE form_id = $1 ORDER BY position', [row.form_id])).rows;
    const data = row.data || {};
    await routeLead({ form, formFields: fields, submission: row, data, contact: extractContact(fields, data), incomplete: true });
    const after = (await query('SELECT deal_id, prospect_id, routing_error FROM external_form_submissions WHERE id = $1', [id])).rows[0];
    if (!after?.deal_id && !after?.prospect_id) {
      await query('UPDATE external_form_submissions SET recovery_status = $2 WHERE id = $1', [id, row.recovery_status]);
      return res.status(400).json({ error: after?.routing_error || 'Não foi possível criar o lead' });
    }
    res.json({ success: true, deal_id: after.deal_id, prospect_id: after.prospect_id });
  } catch (error) {
    logError('Error on form recovery action:', error);
    res.status(500).json({ error: 'Não foi possível concluir. Tente de novo' });
  }
});

router.get('/:id', authenticate, async (req, res) => {
  try {
    const orgIds = await getUserOrgIds(req.userId);
    if (orgIds.length === 0) return res.status(403).json({ error: 'No organization' });

    const formResult = await query(
      `SELECT * FROM external_forms WHERE id = $1 AND organization_id = ANY($2)`,
      [req.params.id, orgIds]
    );
    
    if (!formResult.rows[0]) {
      return res.status(404).json({ error: 'Form not found' });
    }

    const fieldsResult = await query(
      `SELECT * FROM external_form_fields WHERE form_id = $1 ORDER BY position`,
      [req.params.id]
    );

    res.json({
      ...formResult.rows[0],
      fields: fieldsResult.rows
    });
  } catch (error) {
    logError('Error fetching form:', error);
    res.status(500).json({ error: error.message });
  }
});

// Create form
router.post('/', authenticate, async (req, res) => {
  try {
    const org = await getUserOrg(req.userId);
    if (!org) return res.status(403).json({ error: 'No organization' });

    const {
      name,
      description,
      logo_url,
      logo_size,
      primary_color,
      background_color,
      text_color,
      button_text,
      button_text_color,
      field_background_color,
      field_border_color,
      field_text_color,
      label_color,
      welcome_message,
      thank_you_message,
      redirect_url,
      trigger_flow_id,
      connection_id,
      lead_target,
      crm_funnel_id,
      use_round_robin,
      round_robin_user_ids,
      display_mode,
      transition_type,
      referral_enabled,
      referral_message,
      redirect_delay_seconds,
      fb_pixel_id,
      google_ads_conversion_id,
      google_ads_conversion_label,
      round_robin_user_flows,
      deal_title_template,
      crm_stage_id,
      owner_user_id,
      endings,
      save_partial,
      recovery,
      on_finish,
      fields
    } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Nome é obrigatório' });
    }

    const slug = await generateSlug(org.organization_id, name);

    // Create form
    const formResult = await query(
      `INSERT INTO external_forms (
        organization_id, name, slug, description, logo_url, logo_size,
        primary_color, background_color, text_color, button_text, button_text_color,
        field_background_color, field_border_color, field_text_color, label_color,
        welcome_message, thank_you_message, redirect_url,
        trigger_flow_id, connection_id, created_by, display_mode, transition_type,
        lead_target, crm_funnel_id, use_round_robin, round_robin_user_ids,
        referral_enabled, referral_message,
        redirect_delay_seconds, fb_pixel_id, google_ads_conversion_id, google_ads_conversion_label,
        round_robin_user_flows, deal_title_template, crm_stage_id, owner_user_id, endings, save_partial, recovery, on_finish
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41)
      RETURNING *`,
      [
        org.organization_id, name, slug, description, logo_url, logo_size || 48,
        primary_color || '#6366f1', background_color || '#ffffff',
        text_color || '#1f2937', button_text || 'Enviar', button_text_color || '#ffffff',
        field_background_color || '#ffffff', field_border_color || '#d1d5db',
        field_text_color || '#111827', label_color || (text_color || '#1f2937'),
        welcome_message || 'Olá! Vamos começar?',
        thank_you_message || 'Obrigado pelo contato! Em breve entraremos em contato.',
        redirect_url, trigger_flow_id || null, connection_id || null, req.userId,
        normalizeDisplayMode(display_mode), transition_type || 'slide-right',
        normalizeLeadTarget(lead_target), crm_funnel_id || null,
        !!use_round_robin, normalizeUuidArray(round_robin_user_ids),
        !!referral_enabled, referral_message || null,
        Number.isFinite(Number(redirect_delay_seconds)) ? Number(redirect_delay_seconds) : 3,
        fb_pixel_id || null, google_ads_conversion_id || null, google_ads_conversion_label || null,
        JSON.stringify(round_robin_user_flows && typeof round_robin_user_flows === 'object' ? round_robin_user_flows : {}),
        deal_title_template || null,
        crm_stage_id || null,
        owner_user_id || null,
        JSON.stringify(cleanEndings(endings)),
        save_partial === true,
        JSON.stringify(recoveryToSave(recovery)),
        on_finish ? JSON.stringify(normalizeOnFinish(on_finish)) : null,
      ]
    );

    const form = formResult.rows[0];

    // Create default fields if none provided
    const formFields = fields && fields.length > 0 ? fields : [
      { field_key: 'name', field_label: 'Qual é o seu nome?', field_type: 'text', is_required: true },
      { field_key: 'phone', field_label: 'Seu telefone com DDD', field_type: 'phone', is_required: true, placeholder: '(11) 99999-9999' },
      { field_key: 'city', field_label: 'Em qual cidade você está?', field_type: 'text', is_required: false },
      { field_key: 'state', field_label: 'E o estado?', field_type: 'text', is_required: false },
    ];

    for (let i = 0; i < formFields.length; i++) {
      const field = formFields[i];
      await query(
        `INSERT INTO external_form_fields (form_id, field_key, field_label, field_type, placeholder, is_required, validation_regex, options, position, logic)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          form.id, field.field_key, field.field_label, normalizeFieldType(field.field_type),
          field.placeholder, field.is_required || false, field.validation_regex,
          optionsToSave(field), i, JSON.stringify(cleanLogic(field.logic))
        ]
      );
    }

    // Fetch created fields
    const fieldsResult = await query(
      `SELECT * FROM external_form_fields WHERE form_id = $1 ORDER BY position`,
      [form.id]
    );

    logInfo('External form created', { formId: form.id, slug: form.slug });
    
    res.json({
      ...form,
      fields: fieldsResult.rows
    });
  } catch (error) {
    logError('Error creating external form:', error);
    res.status(500).json({ error: error.message });
  }
});

// Duplicate form
router.post('/:id/duplicate', authenticate, async (req, res) => {
  try {
    const org = await getUserOrg(req.userId);
    if (!org) return res.status(403).json({ error: 'No organization' });
    const orgIds = await getUserOrgIds(req.userId);

    const formResult = await query(
      `SELECT *
       FROM external_forms
       WHERE id = $1 AND organization_id = ANY($2)`,
      [req.params.id, orgIds]
    );

    const sourceForm = formResult.rows[0];
    if (!sourceForm) {
      return res.status(404).json({ error: 'Form not found' });
    }

    const fieldsResult = await query(
      `SELECT *
       FROM external_form_fields
       WHERE form_id = $1
       ORDER BY position`,
      [req.params.id]
    );

    const duplicateName = `${sourceForm.name} (Cópia)`;
    const duplicateSlug = await generateSlug(org.organization_id, duplicateName);

    const duplicatedFormResult = await query(
      `INSERT INTO external_forms (
        organization_id, name, slug, description, is_active, logo_url, logo_size,
        primary_color, background_color, text_color, button_text, button_text_color,
        field_background_color, field_border_color, field_text_color, label_color,
        welcome_message, thank_you_message, redirect_url, trigger_flow_id, connection_id,
        created_by, display_mode, transition_type, lead_target, crm_funnel_id,
        use_round_robin, round_robin_user_ids, round_robin_last_index, crm_stage_id, owner_user_id, endings, save_partial, recovery, on_finish
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, -1, $29, $30, $31, $32, $33, $34)
      RETURNING *`,
      [
        sourceForm.organization_id,
        duplicateName,
        duplicateSlug,
        sourceForm.description,
        sourceForm.is_active,
        sourceForm.logo_url,
        sourceForm.logo_size,
        sourceForm.primary_color,
        sourceForm.background_color,
        sourceForm.text_color,
        sourceForm.button_text,
        sourceForm.button_text_color,
        sourceForm.field_background_color,
        sourceForm.field_border_color,
        sourceForm.field_text_color,
        sourceForm.label_color,
        sourceForm.welcome_message,
        sourceForm.thank_you_message,
        sourceForm.redirect_url,
        sourceForm.trigger_flow_id,
        sourceForm.connection_id,
        req.userId,
        normalizeDisplayMode(sourceForm.display_mode),
        sourceForm.transition_type || 'slide-right',
        normalizeLeadTarget(sourceForm.lead_target),
        sourceForm.crm_funnel_id,
        !!sourceForm.use_round_robin,
        normalizeUuidArray(sourceForm.round_robin_user_ids),
        sourceForm.crm_stage_id || null,
        sourceForm.owner_user_id || null,
        JSON.stringify(cleanEndings(sourceForm.endings)),
        sourceForm.save_partial === true,
        JSON.stringify(recoveryToSave(sourceForm.recovery)),
        sourceForm.on_finish ? JSON.stringify(normalizeOnFinish(sourceForm.on_finish)) : null,
      ]
    );

    const duplicatedForm = duplicatedFormResult.rows[0];

    for (const field of fieldsResult.rows) {
      await query(
        `INSERT INTO external_form_fields (
          form_id, field_key, field_label, field_type, placeholder,
          is_required, validation_regex, options, position, logic
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          duplicatedForm.id,
          field.field_key,
          field.field_label,
          normalizeFieldType(field.field_type),
          field.placeholder,
          field.is_required,
          field.validation_regex,
          optionsToSave(field),
          field.position,
          JSON.stringify(cleanLogic(field.logic)),
        ]
      );
    }

    const duplicatedFields = await query(
      `SELECT *
       FROM external_form_fields
       WHERE form_id = $1
       ORDER BY position`,
      [duplicatedForm.id]
    );

    res.json({
      ...duplicatedForm,
      fields: duplicatedFields.rows,
    });
  } catch (error) {
    logError('Error duplicating external form:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update form
router.put('/:id', authenticate, async (req, res) => {
  try {
    const orgIds = await getUserOrgIds(req.userId);
    if (orgIds.length === 0) return res.status(403).json({ error: 'No organization' });

    const {
      name,
      description,
      is_active,
      logo_url,
      logo_size,
      primary_color,
      background_color,
      text_color,
      button_text,
      button_text_color,
      field_background_color,
      field_border_color,
      field_text_color,
      label_color,
      welcome_message,
      thank_you_message,
      redirect_url,
      trigger_flow_id,
      connection_id,
      lead_target,
      crm_funnel_id,
      use_round_robin,
      round_robin_user_ids,
      display_mode,
      transition_type,
      referral_enabled,
      referral_message,
      redirect_delay_seconds,
      fb_pixel_id,
      google_ads_conversion_id,
      google_ads_conversion_label,
      round_robin_user_flows,
      deal_title_template,
      crm_stage_id,
      owner_user_id,
      endings,
      save_partial,
      recovery,
      on_finish,
      fields
    } = req.body;

    const normalizedDisplayMode = display_mode === undefined ? null : normalizeDisplayMode(display_mode);
    const normalizedLeadTarget = lead_target === undefined ? null : normalizeLeadTarget(lead_target);
    const normalizedRoundRobinUserIds = Array.isArray(round_robin_user_ids)
      ? normalizeUuidArray(round_robin_user_ids)
      : null;
    const normalizedTransitionType = transition_type === undefined ? null : (transition_type || 'slide-right');
    const normalizedCrmFunnelId = crm_funnel_id === undefined ? null : (crm_funnel_id || null);
    const normalizedTriggerFlowId = trigger_flow_id === undefined ? null : (trigger_flow_id || null);
    const normalizedConnectionId = connection_id === undefined ? null : (connection_id || null);
    const normalizedRedirectDelay = Number.isFinite(Number(redirect_delay_seconds)) ? Number(redirect_delay_seconds) : null;
    const normalizedRoundRobinUserFlows = round_robin_user_flows && typeof round_robin_user_flows === 'object'
      ? JSON.stringify(round_robin_user_flows)
      : null;

    const currentRecovery = recovery === undefined ? null : (await query(
      `SELECT recovery FROM external_forms WHERE id = $1 AND organization_id = ANY($2)`,
      [req.params.id, orgIds]
    )).rows[0]?.recovery;

    // Update form
    const updateResult = await query(
      `UPDATE external_forms SET
        name = COALESCE($1, name),
        description = $2,
        is_active = COALESCE($3, is_active),
        logo_url = $4,
        logo_size = COALESCE($17, logo_size),
        primary_color = COALESCE($5, primary_color),
        background_color = COALESCE($6, background_color),
        text_color = COALESCE($7, text_color),
        button_text = COALESCE($8, button_text),
        button_text_color = COALESCE($19, button_text_color),
        field_background_color = COALESCE($20, field_background_color),
        field_border_color = COALESCE($21, field_border_color),
        field_text_color = COALESCE($22, field_text_color),
        label_color = COALESCE($23, label_color),
        welcome_message = COALESCE($9, welcome_message),
        thank_you_message = COALESCE($10, thank_you_message),
        redirect_url = $11,
        trigger_flow_id = $12,
        connection_id = $13,
        display_mode = COALESCE($16, display_mode),
        transition_type = COALESCE($18, transition_type),
        lead_target = COALESCE($24, lead_target),
        crm_funnel_id = COALESCE($25, crm_funnel_id),
        use_round_robin = COALESCE($26, use_round_robin),
        round_robin_user_ids = COALESCE($27, round_robin_user_ids),
        referral_enabled = COALESCE($28, referral_enabled),
        referral_message = COALESCE($29, referral_message),
        redirect_delay_seconds = COALESCE($30, redirect_delay_seconds),
        fb_pixel_id = $31,
        google_ads_conversion_id = $32,
        google_ads_conversion_label = $33,
        round_robin_user_flows = COALESCE($34, round_robin_user_flows),
        deal_title_template = $35,
        crm_stage_id = CASE WHEN $37 THEN $36::uuid ELSE crm_stage_id END,
        owner_user_id = CASE WHEN $39 THEN $38::uuid ELSE owner_user_id END,
        endings = COALESCE($40::jsonb, endings),
        save_partial = COALESCE($41::boolean, save_partial),
        recovery = COALESCE($42::jsonb, recovery),
        on_finish = COALESCE($43::jsonb, on_finish),
        updated_at = NOW()
       WHERE id = $14 AND organization_id = ANY($15)
       RETURNING *`,
      [
        name, description, is_active, logo_url, primary_color,
        background_color, text_color, button_text, welcome_message,
        thank_you_message, redirect_url, normalizedTriggerFlowId,
        normalizedConnectionId, req.params.id, orgIds,
        normalizedDisplayMode,
        logo_size,
        normalizedTransitionType,
        button_text_color ?? null,
        field_background_color ?? null,
        field_border_color ?? null,
        field_text_color ?? null,
        label_color ?? null,
        normalizedLeadTarget,
        normalizedCrmFunnelId,
        typeof use_round_robin === 'boolean' ? use_round_robin : null,
        normalizedRoundRobinUserIds,
        typeof referral_enabled === 'boolean' ? referral_enabled : null,
        referral_message ?? null,
        normalizedRedirectDelay,
        fb_pixel_id ?? null,
        google_ads_conversion_id ?? null,
        google_ads_conversion_label ?? null,
        normalizedRoundRobinUserFlows,
        deal_title_template ?? null,
        crm_stage_id || null,
        crm_stage_id !== undefined,
        owner_user_id || null,
        owner_user_id !== undefined,
        endings === undefined ? null : JSON.stringify(cleanEndings(endings)),
        typeof save_partial === 'boolean' ? save_partial : null,
        recovery === undefined ? null : JSON.stringify(recoveryToSave(recovery, currentRecovery)),
        on_finish ? JSON.stringify(normalizeOnFinish(on_finish)) : null,
      ]
    );

    if (!updateResult.rows[0]) {
      return res.status(404).json({ error: 'Form not found' });
    }

    // Update fields if provided
    if (fields && Array.isArray(fields)) {
      // Get existing field IDs
      const existing = await query(
        `SELECT id FROM external_form_fields WHERE form_id = $1`,
        [req.params.id]
      );
      const existingIds = existing.rows.map(r => r.id);
      const newIds = fields.filter(f => f.id).map(f => f.id);
      
      // Delete removed fields
      const toDelete = existingIds.filter(id => !newIds.includes(id));
      if (toDelete.length > 0) {
        await query(`DELETE FROM external_form_fields WHERE id = ANY($1)`, [toDelete]);
      }

      // Upsert fields
      for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        if (field.id) {
          await query(
            `UPDATE external_form_fields SET
              field_label = $1, field_type = $2, placeholder = $3,
              is_required = $4, validation_regex = $5, options = $6, position = $7,
              logic = COALESCE($9::jsonb, logic)
             WHERE id = $8`,
            [
              field.field_label, normalizeFieldType(field.field_type), field.placeholder,
              field.is_required, field.validation_regex,
              optionsToSave(field), i, field.id,
              field.logic === undefined ? null : JSON.stringify(cleanLogic(field.logic))
            ]
          );
        } else {
          await query(
            `INSERT INTO external_form_fields (form_id, field_key, field_label, field_type, placeholder, is_required, validation_regex, options, position, logic)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              req.params.id, field.field_key, field.field_label, normalizeFieldType(field.field_type),
              field.placeholder, field.is_required || false, field.validation_regex,
              optionsToSave(field), i, JSON.stringify(cleanLogic(field.logic))
            ]
          );
        }
      }
    }

    // Fetch updated form
    const formResult = await query(
      `SELECT * FROM external_forms WHERE id = $1`,
      [req.params.id]
    );
    const fieldsResult = await query(
      `SELECT * FROM external_form_fields WHERE form_id = $1 ORDER BY position`,
      [req.params.id]
    );

    res.json({
      ...formResult.rows[0],
      fields: fieldsResult.rows
    });
  } catch (error) {
    logError('Error updating external form:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete form
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const orgIds = await getUserOrgIds(req.userId);
    if (orgIds.length === 0) return res.status(403).json({ error: 'No organization' });

    await query(
      `DELETE FROM external_forms WHERE id = $1 AND organization_id = ANY($2)`,
      [req.params.id, orgIds]
    );
    
    res.json({ success: true });
  } catch (error) {
    logError('Error deleting external form:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get form submissions
router.get('/:id/submissions', authenticate, async (req, res) => {
  try {
    const orgIds = await getUserOrgIds(req.userId);
    if (orgIds.length === 0) return res.status(403).json({ error: 'No organization' });

    // Com page: { rows, total }. Sem page: só a lista (formato antigo).
    const { start, end, status } = req.query;
    const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
      && new Date(v).toISOString().slice(0, 10) === v;
    if ((start && !isDate(start)) || (end && !isDate(end))) {
      return res.status(400).json({ error: 'Data inválida' });
    }
    const paged = req.query.page !== undefined;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || (paged ? 25 : 100), 1), 1000);
    const offset = paged
      ? (Math.max(parseInt(req.query.page, 10) || 1, 1) - 1) * limit
      : Math.max(parseInt(req.query.offset, 10) || 0, 0);

    // Dias inteiros no horário de Brasília
    const where = `s.form_id = $1 AND s.organization_id = ANY($2)
         AND ($3::date IS NULL OR s.created_at >= ($3::date)::timestamp AT TIME ZONE 'America/Sao_Paulo')
         AND ($4::date IS NULL OR s.created_at < ($4::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
         AND ($5::boolean IS NULL OR COALESCE(s.is_partial, false) = $5::boolean)`;
    const onlyPartial = { complete: false, incomplete: true }[status] ?? null;
    const params = [req.params.id, orgIds, start || null, end || null, onlyPartial];

    const result = await query(
      `SELECT s.*, p.name as prospect_name, p.converted_at as prospect_converted_at,
        f.name as funnel_name, st.name as stage_name, u.name as deal_owner_name
       FROM external_form_submissions s
       LEFT JOIN crm_prospects p ON p.id = s.prospect_id
       LEFT JOIN crm_deals d ON d.id = s.deal_id
       LEFT JOIN crm_funnels f ON f.id = d.funnel_id
       LEFT JOIN crm_stages st ON st.id = d.stage_id
       LEFT JOIN users u ON u.id = d.owner_id
       WHERE ${where}
       ORDER BY s.created_at DESC, s.id
       LIMIT $6 OFFSET $7`,
      [...params, limit, offset]
    );
    if (!paged) return res.json(result.rows);

    const count = await query(`SELECT COUNT(*)::int AS total FROM external_form_submissions s WHERE ${where}`, params);
    res.json({ rows: result.rows, total: count.rows[0].total });
  } catch (error) {
    logError('Error fetching submissions:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// LEADS: contato, gravação e destino (CRM ou Carteira)
// ============================================

const cleanToken = (value) => (/^[\w-]{16,64}$/.test(String(value || '')) ? String(value) : null);

function extractContact(formFields, data) {
  const text = (value, max) => String(value || '').trim().slice(0, max);
  // Pergunta de nome criada à mão tem código próprio (field_123): acha pelo título
  const nameField = formFields.find((f) => f.field_type === 'text' && data[f.field_key]
    && /\bnome\b/i.test(f.field_label) && !/empresa|fantasia|raz[ãa]o|m[ãa]e|\bpai\b/i.test(f.field_label));
  const phoneKeys = formFields.filter((f) => ['phone', 'whatsapp'].includes(f.field_type)).map((f) => f.field_key);
  const rawPhone = [...phoneKeys.map((key) => data[key]), data.phone, data.telefone, data.whatsapp]
    .find((value) => String(value || '').trim());
  return {
    name: text(data.name || data.nome || (nameField && data[nameField.field_key]), 255),
    phone: text(String(rawPhone || '').replace(/\D/g, ''), 50),
    email: text(data.email, 255),
    city: text(data.city || data.cidade, 100),
    state: text(data.state || data.estado || data.uf, 50),
  };
}

/** Grava o envio final. Devolve null se este mesmo envio já tinha sido gravado. */
async function saveCompleteSubmission({ form, data, contact, token, meta }) {
  const { name, phone, email, city, state } = contact;
  // Segunda volta: um salvamento incompleto pode ter entrado entre a busca e a gravação
  for (let attempt = 0; attempt < 2; attempt++) {
    const found = await query(
      `SELECT id, is_partial FROM external_form_submissions
        WHERE form_id = $1
          AND (partial_token = $2 OR (is_partial AND phone = NULLIF($3, '') AND created_at > NOW() - INTERVAL '30 days'))
        ORDER BY (partial_token = $2) DESC NULLS LAST, (deal_id IS NOT NULL OR prospect_id IS NOT NULL) DESC, created_at DESC
        LIMIT 1`,
      [form.id, token, phone]
    );
    const existing = found.rows[0];
    if (existing && !existing.is_partial) return null;

    const values = [JSON.stringify(data), name, phone, email, city, state, ...meta, token];
    const saved = existing
      ? await query(
        `UPDATE external_form_submissions SET
           data = $1, name = $2, phone = $3, email = $4, city = $5, state = $6,
           ip_address = $7, user_agent = $8, referrer = COALESCE($9, referrer), utm_source = COALESCE($10, utm_source),
           utm_medium = COALESCE($11, utm_medium), utm_campaign = COALESCE($12, utm_campaign),
           partial_token = COALESCE($13, partial_token), is_partial = false, updated_at = NOW()
         WHERE id = $14 AND is_partial
         RETURNING *`,
        [...values, existing.id]
      )
      : await query(
        `INSERT INTO external_form_submissions (
           data, name, phone, email, city, state, ip_address, user_agent, referrer,
           utm_source, utm_medium, utm_campaign, partial_token, form_id, organization_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (partial_token) DO NOTHING
         RETURNING *`,
        [...values, form.id, form.organization_id]
      );
    if (saved.rows[0]) {
      await dropOlderPartials(form.id, phone, saved.rows[0].id);
      return saved.rows[0];
    }
  }
  return null;
}

/** Junta tentativas da mesma pessoa que ainda não viraram lead, sem perder as mensagens já enviadas a ela */
async function dropOlderPartials(formId, phone, keepId) {
  if (!phone) return;
  const old = await query(
    `DELETE FROM external_form_submissions
      WHERE form_id = $1 AND phone = $2 AND id <> $3 AND is_partial AND deal_id IS NULL AND prospect_id IS NULL
      RETURNING created_at, recovery_step, recovery_at, recovery_status, recovery_conversation_id`,
    [formId, phone, keepId]
  );
  const last = old.rows
    .filter((r) => (r.recovery_step > 0 || r.recovery_status === 'discarded') && Date.now() - new Date(r.created_at) < 30 * 86400000)
    .sort((a, b) => b.recovery_step - a.recovery_step)[0];
  if (!last) return;
  await query(
    `UPDATE external_form_submissions SET recovery_step = $2, recovery_at = $3, recovery_status = $4, recovery_conversation_id = $5
      WHERE id = $1 AND recovery_step < $2 + 1`,
    [keepId, last.recovery_step, last.recovery_at, last.recovery_status === 'error' ? null : last.recovery_status, last.recovery_conversation_id]
  );
}

/** A pessoa terminou depois que a equipe mandou o incompleto para o CRM: completa o mesmo cadastro. */
async function completeRoutedLead({ form, submission, data, contact }) {
  const json = JSON.stringify(data);
  if (submission.deal_id) {
    const deal = await query(
      `UPDATE crm_deals SET custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $2::jsonb,
         description = CASE WHEN description LIKE 'Cadastro incompleto no formulário%' THEN $3 ELSE description END,
         updated_at = NOW()
       WHERE id = $1 RETURNING owner_id`,
      [submission.deal_id, json, `Lead recebido pelo formulário "${form.name}"`]
    );
    return deal.rows[0]?.owner_id || form.created_by || null;
  }
  const prospect = await query(
    `UPDATE crm_prospects SET custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $2::jsonb,
       email = COALESCE(NULLIF($3, ''), email), city = COALESCE(NULLIF($4, ''), city), state = COALESCE(NULLIF($5, ''), state)
     WHERE id = $1 RETURNING responsible_user_id`,
    [submission.prospect_id, json, contact.email, contact.city, contact.state]
  );
  return prospect.rows[0]?.responsible_user_id || form.created_by || null;
}

/** Manda o lead para o CRM ou a Carteira. Devolve o responsável. */
async function routeLead({ form, formFields, submission, data, contact, incomplete = false }) {
  const { name, phone, email, city, state } = contact;
  if (submission.deal_id || submission.prospect_id) {
    try {
      return await completeRoutedLead({ form, submission, data, contact });
    } catch (error) {
      logError('Error completing routed form lead:', error);
      return form.created_by || null;
    }
  }

  let assignedUserId = form.created_by || null;

  try {
    if (form.use_round_robin) {
      if (phone) assignedUserId = await resolveRoundRobinOwnerId(form);
    } else {
      assignedUserId = (await resolveFixedOwnerId(form)) || assignedUserId;
    }
  } catch (assignmentError) {
    logError('Error resolving owner for external form:', assignmentError);
  }

  // Route lead to prospect or directly into CRM
  const shouldCreateCrmDeal = normalizeLeadTarget(form.lead_target) === 'crm' && !!form.crm_funnel_id;
  logInfo('External form lead routing decision', {
    formId: form.id,
    formLeadTarget: form.lead_target,
    formCrmFunnelId: form.crm_funnel_id,
    formUseRoundRobin: form.use_round_robin,
    shouldCreateCrmDeal,
  });
  if (shouldCreateCrmDeal || phone) {
    try {
      if (shouldCreateCrmDeal) {
        await ensureCrmDealCustomFieldsForExternalForm(form.organization_id, formFields);

        // Etapa escolhida no formulário; se não for mais deste funil, a primeira
        const stageResult = await query(
          `SELECT id
           FROM crm_stages
           WHERE funnel_id = $1
           ORDER BY (id = $2::uuid) DESC NULLS LAST, position ASC
           LIMIT 1`,
          [form.crm_funnel_id, form.crm_stage_id || null]
        );

        if (stageResult.rows.length === 0) {
          throw new Error('Funil do CRM sem etapa inicial configurada');
        }

        const createdByUserId = form.created_by || await getFirstOrgUserId(form.organization_id);
        const ownerId = assignedUserId || createdByUserId;
        const companyId = await ensureDefaultCompanyId(form.organization_id, createdByUserId);
        const contactId = phone
          ? await findOrCreateCrmContact(form.organization_id, createdByUserId, name, phone, city, state)
          : null;

        const maxPosResult = await query(
          `SELECT COALESCE(MAX(position), -1) + 1 AS new_position
           FROM crm_deals
           WHERE stage_id = $1 AND organization_id = $2`,
          [stageResult.rows[0].id, form.organization_id]
        );
        const nextPosition = Number(maxPosResult.rows[0]?.new_position ?? 0);

        const dealTitle = resolveDealTitle(form.deal_title_template, { name, phone, email, city, state, ...data }) || name || phone;

        const dealResult = await query(
          `INSERT INTO crm_deals (
            organization_id, funnel_id, stage_id, position, company_id, title,
            description, owner_id, created_by, custom_fields
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
          RETURNING id`,
          [
            form.organization_id,
            form.crm_funnel_id,
            stageResult.rows[0].id,
            nextPosition,
            companyId,
            dealTitle,
            incomplete
                ? `Cadastro incompleto no formulário "${form.name}": a pessoa começou e não terminou`
                : `Lead recebido pelo formulário "${form.name}"`,
            ownerId,
            createdByUserId,
            JSON.stringify(data || {}),
          ]
        );

        if (contactId) {
          await query(
            `INSERT INTO crm_deal_contacts (deal_id, contact_id, is_primary)
             VALUES ($1, $2, true)
             ON CONFLICT (deal_id, contact_id) DO NOTHING`,
            [dealResult.rows[0].id, contactId]
          );
        }

        // Trace the deal back to the submission it came from, so "Ver Leads"
        // can show whether each lead actually reached the CRM (and which
        // card) without anyone having to dig through server logs.
        await query(
          `UPDATE external_form_submissions SET deal_id = $1 WHERE id = $2`,
          [dealResult.rows[0].id, submission.id]
        );

        emitLeadEvent({
          organizationId: form.organization_id,
          dealId: dealResult.rows[0].id,
          contactPhone: phone || null,
          eventType: 'lead_created',
          payload: {
            source: 'external_form',
            form_id: form.id,
            form_name: form.name,
            funnel_id: form.crm_funnel_id,
            stage_id: stageResult.rows[0].id,
          },
          source: 'external_form',
        }).catch((err) => logError('emit external form lead_created failed', err));

        setTimeout(() => {
          onDealStageChanged(dealResult.rows[0].id, stageResult.rows[0].id, form.organization_id)
            .catch((err) => logError('initial onDealStageChanged from external form failed', err));
        }, 1500);
      } else {
        const prospectResult = await query(
          `INSERT INTO crm_prospects (
            organization_id, name, phone, email, city, state, source, custom_fields
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (carteira_id, phone) DO UPDATE SET
            name = COALESCE(NULLIF(EXCLUDED.name, ''), crm_prospects.name),
            email = COALESCE(NULLIF(EXCLUDED.email, ''), crm_prospects.email),
            city = COALESCE(NULLIF(EXCLUDED.city, ''), crm_prospects.city),
            state = COALESCE(NULLIF(EXCLUDED.state, ''), crm_prospects.state),
            custom_fields = crm_prospects.custom_fields || EXCLUDED.custom_fields
          RETURNING id`,
          [
            form.organization_id, name, phone, email, city, state,
            form.name, JSON.stringify(data)
          ]
        );

        const prospectId = prospectResult.rows[0]?.id;

        if (prospectId) {
          await query(
            `UPDATE external_form_submissions SET prospect_id = $1 WHERE id = $2`,
            [prospectId, submission.id]
          );
        }
      }

      if (phone) {
        try {
        const chatConnection = await resolveDefaultConnectionForUser(
          form.organization_id,
          assignedUserId,
          form.connection_id || null
        );

        if (chatConnection?.id) {
          await query(
            `INSERT INTO chat_contacts (connection_id, phone, name, created_at, updated_at)
             VALUES ($1, $2, $3, NOW(), NOW())
             ON CONFLICT (connection_id, phone) DO UPDATE SET
               name = COALESCE(NULLIF(EXCLUDED.name, ''), chat_contacts.name),
               updated_at = NOW()`,
            [chatConnection.id, await agendaPhone(chatConnection.id, phone), name]
          );
        }
        } catch (chatContactError) {
          logError('Error creating chat contact from external form:', chatContactError);
        }
      }

      // Create notification alert for the form creator
      if (form.created_by) {
        try {
          await query(
            `INSERT INTO user_alerts (user_id, type, title, message, metadata)
             VALUES ($1, 'new_lead', $2, $3, $4)`,
            [
              form.created_by,
              incomplete ? '📝 Cadastro incompleto no formulário' : '📝 Novo Lead via Formulário',
              `${name || 'Novo lead'} ${incomplete ? 'começou e não terminou' : 'preencheu'} o formulário "${form.name}"`,
              JSON.stringify({
                source: 'form',
                form_name: form.name,
                form_slug: form.slug,
                lead_name: name,
                lead_phone: phone,
                lead_email: email,
                lead_target: normalizeLeadTarget(form.lead_target),
                assigned_user_id: assignedUserId,
              })
            ]
          );
        } catch (alertError) {
          logError('Error creating alert for form submission:', alertError);
        }
      }

    } catch (prospectError) {
      logError(
        shouldCreateCrmDeal ? 'Error creating CRM deal from form:' : 'Error creating prospect from form:',
        prospectError
      );
      // Persist the error on the submission itself so "Ver Leads" can show
      // exactly why a lead didn't reach the CRM, without anyone having to
      // dig through server logs (which are too noisy on a busy instance).
      try {
        await query(
          `UPDATE external_form_submissions SET routing_error = $1 WHERE id = $2`,
          [String(prospectError?.message || prospectError).slice(0, 500), submission.id]
        );
      } catch (routingErrorSaveError) {
        logError('Error saving routing_error on submission:', routingErrorSaveError);
      }
      // Don't fail the submission, just log the error
    }
  }

  return assignedUserId;
}

// ============================================
// PUBLIC ROUTES (No auth required)
// ============================================

// Get public form by slug (for rendering)
router.get('/public/:slug', async (req, res) => {
  try {
    const requestedSlug = String(req.params.slug || '').trim().toLowerCase();
    
    if (!requestedSlug) {
      logInfo('Public form requested with empty slug', { ip: req.ip });
      return res.status(404).json({ error: 'Formulário não encontrado' });
    }

    logInfo('Public form lookup', { slug: requestedSlug });

    const formResult = await query(
      `SELECT f.id, f.name, f.slug, f.description, f.logo_url, f.logo_size,
        f.primary_color, f.background_color, f.text_color,
        f.button_text, f.button_text_color, f.field_background_color, f.field_border_color,
        f.field_text_color, f.label_color, f.welcome_message, f.is_active, f.display_mode,
        f.transition_type, f.redirect_url, f.thank_you_message,
        f.referral_enabled, f.referral_message,
        f.redirect_delay_seconds, f.fb_pixel_id, f.google_ads_conversion_id, f.google_ads_conversion_label,
        f.save_partial,
        o.name as organization_name
       FROM external_forms f
       JOIN organizations o ON o.id = f.organization_id
       WHERE (LOWER(f.slug) = LOWER($1) OR f.id::text = $1 OR f.id = (CASE WHEN $1 ~ '^[0-9a-fA-F-]{36}$' THEN $1::uuid ELSE NULL END)) `,
      [requestedSlug]
    );

    if (!formResult.rows[0]) {
      // Diagnostic: check if form exists but is inactive or has different slug
      const diagnostic = await query(
        `SELECT id, slug, is_active FROM external_forms WHERE LOWER(slug) = LOWER($1) OR id::text = $1 OR id = (CASE WHEN $1 ~ '^[0-9a-fA-F-]{36}$' THEN $1::uuid ELSE NULL END)`,
        [requestedSlug]
      );
      
      logInfo('Public form not found', { 
        slug: requestedSlug, 
        matches: diagnostic.rows.length,
        found_ids: diagnostic.rows.map(r => r.id),
        inactive: diagnostic.rows.some(r => !r.is_active)
      });
      return res.status(404).json({ error: 'Formulário não encontrado' });
    }

    const fieldsResult = await query(
      `SELECT id, field_key, field_label, field_type, placeholder, is_required, options, logic
       FROM external_form_fields 
       WHERE form_id = $1 
       ORDER BY position`,
      [formResult.rows[0].id]
    );

    // Increment view count
    await query(
      `UPDATE external_forms SET views_count = views_count + 1 WHERE id = $1`,
      [formResult.rows[0].id]
    );

    const response = {
      ...formResult.rows[0],
      // Ensure typeform is the default when display_mode is missing or invalid
      display_mode: ['chat', 'typeform', 'standard', 'survey'].includes(formResult.rows[0].display_mode)
        ? formResult.rows[0].display_mode
        : 'typeform',
      fields: fieldsResult.rows
    };

    res.json(response);
  } catch (error) {
    logError('Error fetching public form:', error);
    res.status(500).json({ error: error.message });
  }
});

// Validate that a phone number is a real, registered WhatsApp account before
// the visitor moves on (not just a format check). Resolves the form's own
// connection internally -- the visitor never sees/supplies a connection_id.
// Meta Cloud API connections have no such check (checkNumber always returns
// true for them), so `checked: false` tells the frontend not to treat this
// as a real negative/positive and simply not block on it.
router.post('/public/:slug/validate-phone', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone || !String(phone).trim()) {
      return res.status(400).json({ error: 'Telefone é obrigatório' });
    }

    const formResult = await query(
      `SELECT id, organization_id, connection_id
       FROM external_forms
       WHERE (LOWER(slug) = LOWER($1) OR id::text = $1 OR id = (CASE WHEN $1 ~ '^[0-9a-fA-F-]{36}$' THEN $1::uuid ELSE NULL END))`,
      [req.params.slug]
    );

    if (!formResult.rows[0]) {
      return res.status(404).json({ error: 'Formulário não encontrado' });
    }

    const form = formResult.rows[0];
    const connection = await resolveDefaultConnectionForUser(form.organization_id, null, form.connection_id || null);

    if (!connection) {
      return res.json({ valid: true, checked: false });
    }

    const provider = whatsappProvider.detectProvider(connection);
    if (provider === 'meta') {
      return res.json({ valid: true, checked: false });
    }

    const valid = await whatsappProvider.checkNumber(connection, phone);
    res.json({ valid: !!valid, checked: true });
  } catch (error) {
    logError('Error validating phone for external form:', error);
    // Don't block the visitor over an infra hiccup on our side.
    res.json({ valid: true, checked: false });
  }
});

// Link da mensagem de recuperação: devolve as respostas para a pessoa continuar de onde parou
router.get('/public/:slug/partial/:token', async (req, res) => {
  try {
    const token = cleanToken(req.params.token);
    const found = token ? await query(
      `UPDATE external_form_submissions s SET updated_at = NOW()
         FROM external_forms f
        WHERE f.id = s.form_id AND LOWER(f.slug) = LOWER($1) AND f.is_active
          AND s.partial_token = $2 AND s.is_partial AND s.created_at > NOW() - INTERVAL '30 days'
        RETURNING s.data`,
      [req.params.slug, token]
    ) : { rows: [] };
    res.set('Cache-Control', 'no-store');
    res.json({ data: found.rows[0]?.data || null });
  } catch (error) {
    logError('Error resuming form:', error);
    res.status(500).json({ error: 'Não foi possível continuar o cadastro' });
  }
});

// Cadastro incompleto: a página salva sozinha enquanto a pessoa responde
router.post('/public/:slug/partial', async (req, res) => {
  try {
    const token = cleanToken(req.body?.partial_token);
    const formResult = await query(
      `SELECT id, organization_id, save_partial, is_active FROM external_forms WHERE LOWER(slug) = LOWER($1) OR id::text = $1`,
      [req.params.slug]
    );
    const form = formResult.rows[0];
    if (!token || !form?.is_active || !form.save_partial) return res.json({ saved: false });

    const fields = (await query('SELECT * FROM external_form_fields WHERE form_id = $1 ORDER BY position', [form.id])).rows;
    const sent = req.body.data || {};
    const answers = Object.fromEntries(fields
      .filter((f) => String(sent[f.field_key] ?? '').trim())
      .map((f) => [f.field_key, String(sent[f.field_key]).slice(0, 5000)]));
    const data = keepPathAnswers(fields, answers);
    const contact = extractContact(fields, data);
    // Só vira cadastro com nome e WhatsApp
    if (!contact.name || !isValidBrazilianPhone(contact.phone)) return res.json({ saved: false });

    const { utm_source, utm_medium, utm_campaign, referrer } = req.body;
    const short = (v) => (v ? String(v).slice(0, 100) : null);
    const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
    const saved = await query(
      `INSERT INTO external_form_submissions (
         form_id, organization_id, data, name, phone, email, city, state, ip_address, user_agent, referrer,
         utm_source, utm_medium, utm_campaign, partial_token, is_partial, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, true, NOW())
       ON CONFLICT (partial_token) DO UPDATE SET
         data = EXCLUDED.data, name = EXCLUDED.name, phone = EXCLUDED.phone, email = EXCLUDED.email,
         city = EXCLUDED.city, state = EXCLUDED.state, updated_at = NOW()
       WHERE external_form_submissions.is_partial AND external_form_submissions.form_id = EXCLUDED.form_id
       RETURNING id`,
      [
        form.id, form.organization_id, JSON.stringify(data),
        contact.name, contact.phone, contact.email, contact.city, contact.state,
        ip, req.headers['user-agent'], referrer || null, short(utm_source), short(utm_medium), short(utm_campaign), token,
      ]
    );
    if (saved.rows[0]) await dropOlderPartials(form.id, contact.phone, saved.rows[0].id);
    res.json({ saved: saved.rows.length > 0 });
  } catch (error) {
    logError('Error saving partial form:', error);
    res.status(500).json({ error: 'Não foi possível salvar' });
  }
});

// Submit form (public)
router.post('/public/:slug/submit', async (req, res) => {
  try {
    const { utm_source, utm_medium, utm_campaign, referrer, referrals } = req.body;
    const token = cleanToken(req.body.partial_token);

    // Get form
    const formResult = await query(
      `SELECT f.*, c.instance_id, c.wapi_token
        FROM external_forms f
        LEFT JOIN connections c ON c.id = f.connection_id
        WHERE (LOWER(f.slug) = LOWER($1) OR f.id::text = $1 OR f.id = (CASE WHEN $1 ~ '^[0-9a-fA-F-]{36}$' THEN $1::uuid ELSE NULL END)) `,
      [req.params.slug]
    );

    if (!formResult.rows[0] || !formResult.rows[0].is_active) {
      return res.status(404).json({ error: 'Formulário não encontrado' });
    }

    const form = formResult.rows[0];
    const fieldsResult = await query(
      `SELECT field_key, field_label, field_type, is_required, options, position, logic
       FROM external_form_fields
       WHERE form_id = $1
       ORDER BY position`,
      [form.id]
    );
    const formFields = fieldsResult.rows;

    // Só valem as respostas do caminho que a pessoa percorreu
    const data = keepPathAnswers(formFields, req.body.data || {});
    const ending = findEnding(form.endings, data);
    const finalResponse = {
      success: true,
      thank_you_message: ending?.message || form.thank_you_message,
      redirect_url: ending ? ending.redirect_url || null : form.redirect_url,
      redirect_delay_seconds: form.redirect_delay_seconds,
    };

    for (const field of visibleFields(formFields, data)) {
      const rawValue = String(data?.[field.field_key] || '').trim();
      if (field.field_type === 'whatsapp' && rawValue && !isValidBrazilianWhatsApp(rawValue)) {
        return res.status(400).json({ error: `Informe um número de WhatsApp válido para "${field.field_label}".` });
      }
      if (field.field_type === 'phone' && rawValue && !isValidBrazilianPhone(rawValue)) {
        return res.status(400).json({ error: `Informe um telefone válido para "${field.field_label}".` });
      }
    }

    const contact = extractContact(formFields, data);
    const { name, phone, email, city, state } = contact;

    // Get IP and user agent
    const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'];

    // Aproveita o cadastro incompleto da mesma pessoa, se houver
    const submission = await saveCompleteSubmission({
      form, data, contact, token,
      meta: [ip, userAgent, referrer, utm_source, utm_medium, utm_campaign],
    });
    if (!submission) {
      // Mesmo envio repetido (clique duplo ou nova tentativa): já está salvo
      return res.json(finalResponse);
    }

    // Referral ("indicação"): optional, never blocks the submission. Invalid
    // entries (empty name or an unparseable Brazilian WhatsApp number) are
    // silently dropped rather than rejecting the whole survey response.
    logInfo('Survey referral payload received', {
      formId: form.id,
      referralEnabledOnForm: !!form.referral_enabled,
      referralsReceived: Array.isArray(referrals) ? referrals.length : typeof referrals,
    });
    if (form.referral_enabled && Array.isArray(referrals) && referrals.length > 0) {
      try {
        let inserted = 0;
        let skipped = 0;
        for (const referral of referrals) {
          const referralName = String(referral?.name || '').trim();
          const referralPhoneRaw = String(referral?.phone || '').replace(/\D/g, '');
          if (!referralName || !isValidBrazilianWhatsApp(referralPhoneRaw)) {
            skipped++;
            continue;
          }
          const referralPhone = referralPhoneRaw.startsWith('55') ? referralPhoneRaw : `55${referralPhoneRaw}`;
          await query(
            `INSERT INTO external_form_referrals (submission_id, form_id, name, phone)
             VALUES ($1, $2, $3, $4)`,
            [submission.id, form.id, referralName, referralPhone]
          );
          inserted++;
        }
        logInfo('Survey referrals saved', { submissionId: submission.id, inserted, skipped });
      } catch (referralError) {
        logError('Error saving survey referrals:', referralError);
      }
    }

    const assignedUserId = await routeLead({ form, formFields, submission, data, contact });

    // Increment submission count
    await query(
      `UPDATE external_forms SET submissions_count = submissions_count + 1 WHERE id = $1`,
      [form.id]
    );

    // Trigger flow using the assigned seller default connection when possible.
    // If the round-robin winner has their own welcome flow configured
    // (round_robin_user_flows[assignedUserId]), use that instead of the
    // form's generic trigger_flow_id, so the message can be tailored per
    // salesperson (e.g. "Hi, I'm João, thanks for signing up...").
    const sellerFlowId = form.round_robin_user_flows?.[assignedUserId] || null;
    // Sem on_finish: formulário salvo antes desta opção, continua como era
    const onFinish = normalizeOnFinish(form.on_finish) || { type: 'flow', connection_mode: 'seller' };
    const flowIdToTrigger = sellerFlowId || (onFinish.type === 'flow' ? form.trigger_flow_id : null);

    // O cadastro já está salvo: a pessoa não precisa esperar o envio
    res.json(finalResponse);

    if ((flowIdToTrigger || ['text', 'template'].includes(onFinish.type)) && phone) {
      try {
        const flowConnection = onFinish.connection_mode === 'fixed'
          ? (await query(
            'SELECT * FROM connections WHERE id = $1 AND organization_id = $2',
            [form.connection_id, form.organization_id]
          )).rows[0]
          : await resolveDefaultConnectionForUser(form.organization_id, assignedUserId, form.connection_id || null);

        if (!flowIdToTrigger) {
          const message = { text: onFinish.text, template: onFinish.template };
          const problem = messageProblem(flowConnection, message);
          if (problem) throw new Error(problem);
          await sendFormMessage({ connection: flowConnection, phone, rawName: name, formName: form.name, ...message });
          await query('UPDATE external_form_submissions SET processed_at = NOW() WHERE id = $1', [submission.id]);
          return;
        }

        if (!flowConnection?.id) {
          throw new Error('Nenhuma conexão ativa encontrada para disparar o fluxo');
        }

        const conversationId = await ensureConversationForConnection(flowConnection.id, phone, name);
        const initialVariables = {
          nome: name,
          telefone: phone,
          email,
          cidade: city,
          estado: state,
          assigned_user_id: assignedUserId,
          connection_id: flowConnection.id,
          submission_id: submission.id,
          ...data,
        };

        const execResult = await executeFlow(
          flowIdToTrigger,
          conversationId,
          'start',
          initialVariables
        );

        if (!execResult?.success) {
          throw new Error(execResult?.error || 'Falha ao executar fluxo');
        }

        const flowSessionResult = await query(
          `SELECT id
             FROM flow_sessions
            WHERE conversation_id = $1
              AND flow_id = $2
            ORDER BY started_at DESC
            LIMIT 1`,
          [conversationId, flowIdToTrigger]
        );

        await query(
          `UPDATE external_form_submissions SET flow_session_id = $1, processed_at = NOW() WHERE id = $2`,
          [flowSessionResult.rows[0]?.id || null, submission.id]
        );

        logInfo('Flow triggered from external form', {
          formId: form.id,
          flowId: flowIdToTrigger,
          usedSellerFlow: !!sellerFlowId,
          phone,
          connectionId: flowConnection.id,
          assignedUserId,
          conversationId,
        });
      } catch (flowError) {
        logError('Error triggering flow from form:', flowError);
        await query('UPDATE external_form_submissions SET finish_error = $1 WHERE id = $2', [
          String(flowError?.message || flowError).slice(0, 300), submission.id,
        ]).catch(() => {});
      }
    }

    logInfo('External form submission received', {
      formId: form.id,
      submissionId: submission.id,
      phone
    });

  } catch (error) {
    logError('Error submitting form:', error);
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
});

export default router;
