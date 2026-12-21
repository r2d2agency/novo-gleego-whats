import { query } from '../db.js';

// São Paulo is UTC-3 (fixed); scheduled_at is always stored as UTC.
const SP_OFFSET_MS = -3 * 60 * 60 * 1000;
const toSaoPauloDate = (utcDate) => new Date(utcDate.getTime() + SP_OFFSET_MS);
const fromSaoPauloDate = (spDate) => new Date(spDate.getTime() - SP_OFFSET_MS);

/**
 * Redistribui as mensagens pendentes da campanha a partir de agora, respeitando
 * o intervalo, as pausas e a janela de horário dela. Devolve quantas foram.
 */
export async function reschedulePendingMessages(campaign) {
  const pending = await query(
    `SELECT id FROM campaign_messages
      WHERE campaign_id = $1 AND status = 'pending'
      ORDER BY scheduled_at ASC`,
    [campaign.id]
  );

  const minDelay = campaign.min_delay || 120;
  const maxDelay = campaign.max_delay || 300;
  const pauseAfter = campaign.pause_after_messages || 20;
  const pauseDuration = (campaign.pause_duration || 10) * 60; // seconds

  const [startH, startM] = campaign.start_time ? campaign.start_time.split(':').map(Number) : [0, 0];
  const [endH, endM] = campaign.end_time ? campaign.end_time.split(':').map(Number) : [23, 59];

  let currentTime = new Date();
  let messagesSincePause = 0;

  for (let i = 0; i < pending.rows.length; i++) {
    // Past end time → next day start
    let sp = toSaoPauloDate(currentTime);
    let h = sp.getUTCHours();
    let m = sp.getUTCMinutes();
    if (h > endH || (h === endH && m > endM)) {
      sp.setUTCDate(sp.getUTCDate() + 1);
      sp.setUTCHours(startH, startM, 0, 0);
      currentTime = fromSaoPauloDate(sp);
    }

    // Before start time → move to start
    sp = toSaoPauloDate(currentTime);
    h = sp.getUTCHours();
    m = sp.getUTCMinutes();
    if (h < startH || (h === startH && m < startM)) {
      sp.setUTCHours(startH, startM, 0, 0);
      currentTime = fromSaoPauloDate(sp);
    }

    await query(
      `UPDATE campaign_messages SET scheduled_at = $1 WHERE id = $2 AND status = 'pending'`,
      [currentTime.toISOString(), pending.rows[i].id]
    );

    const delay = Math.floor(Math.random() * (maxDelay - minDelay + 1)) + minDelay;
    currentTime = new Date(currentTime.getTime() + delay * 1000);
    messagesSincePause++;

    if (messagesSincePause >= pauseAfter && i < pending.rows.length - 1) {
      currentTime = new Date(currentTime.getTime() + pauseDuration * 1000);
      messagesSincePause = 0;
    }
  }

  return pending.rows.length;
}

/**
 * Campanhas em execução com mensagens acumuladas (o agendador ficou parado): sem isto, tudo que
 * atrasou sairia de uma vez, sem intervalo, com risco de bloqueio do número.
 */
export async function respaceOverdueCampaigns() {
  const overdue = await query(
    `SELECT c.* FROM campaigns c
      WHERE c.status = 'running'
        AND (SELECT COUNT(*) FROM campaign_messages cm
              WHERE cm.campaign_id = c.id AND cm.status = 'pending'
                AND cm.scheduled_at < NOW() - INTERVAL '10 minutes') >= 2`
  );
  for (const campaign of overdue.rows) {
    const n = await reschedulePendingMessages(campaign);
    console.log(`📤 [CAMPAIGN] "${campaign.name}": ${n} mensagem(ns) atrasada(s) redistribuída(s) a partir de agora`);
  }
  return overdue.rows.length;
}
