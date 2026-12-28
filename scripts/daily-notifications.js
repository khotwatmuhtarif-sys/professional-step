const admin = require('firebase-admin');

const DATABASE_URL = process.env.FIREBASE_DATABASE_URL || 'https://stepro-contractors-default-rtdb.europe-west1.firebasedatabase.app';
const GREEN_API_ID_INSTANCE = process.env.GREEN_API_ID_INSTANCE;
const GREEN_API_TOKEN = process.env.GREEN_API_TOKEN;
const GREEN_API_GROUP_ID = process.env.GREEN_API_GROUP_ID;
const SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT;

for (const [name, value] of Object.entries({
  GREEN_API_ID_INSTANCE,
  GREEN_API_TOKEN,
  GREEN_API_GROUP_ID,
  FIREBASE_SERVICE_ACCOUNT: SERVICE_ACCOUNT_JSON,
})) {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(SERVICE_ACCOUNT_JSON);
} catch (e) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT must contain the full Firebase service-account JSON.');
}

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: DATABASE_URL,
});

const db = admin.database();
const MS_DAY = 24 * 60 * 60 * 1000;

function todayRiyadhISO() {
  // YYYY-MM-DD in Saudi Arabia time, independent of the GitHub runner timezone.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const get = t => parts.find(p => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function parseISODate(value) {
  const s = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function addOneYearISO(start) {
  const d = parseISODate(start);
  if (!d) return '';
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

function diffDays(targetISO, todayISO) {
  const a = parseISODate(targetISO);
  const b = parseISODate(todayISO);
  if (!a || !b) return null;
  return Math.round((a - b) / MS_DAY);
}

function isCompletedVisit(v) {
  const s = String(v?.status || '').trim();
  return ['منفذة', 'مكتمل', 'مكتملة', 'تمت المراجعة', 'Completed', 'Done'].some(x => s.toLowerCase() === x.toLowerCase());
}

function isPaid(p) {
  const s = String(p?.status || p?.paymentStatus || '').trim();
  return s === 'مدفوعة' || s === 'مدفوع' || /^paid$/i.test(s) || p?.paid === true || p?.isPaid === true || p?.approved === true;
}

function clientId(c, key) {
  return String(c?.id ?? key ?? '-');
}

function clientName(c) {
  return String(c?.name || 'عميل');
}

// v2.3.95: فرع/مدينة العميل كأول سطر في كل رسالة واتساب (نفس منطق branchLabel في index.html)،
// عشان الفنيين في جروب الواتساب المشترك (الرياض/جدة/الدمام) يعرفون بسرعة هل الإشعار يخصهم.
function branchLabel(city) {
  const map = {
    'الرياض': 'فرع الرياض | Riyadh Branch',
    'جدة': 'فرع جدة | Jeddah Branch',
    'مكة المكرمة': 'فرع مكة المكرمة | Makkah Branch',
    'الدمام': 'فرع الدمام | Dammam Branch',
  };
  const label = map[String(city || '').trim()];
  return label ? `🏷️ ${label}` : null;
}

function withBranchLabel(c, lines) {
  const label = branchLabel(c?.city);
  return label ? [label, ...lines] : lines;
}

function contractEnd(c) {
  return String(c?.contractEndDate || c?.endDate || addOneYearISO(c?.contractStartDate || c?.start) || c?.end || '').slice(0, 10);
}

function visitsOf(c) {
  return [c?.visitSchedule, c?.visitsSchedule, c?.schedule, c?.visitsList, c?.visitsTable].find(Array.isArray) || [];
}

function paymentsOf(c) {
  if (Array.isArray(c?.payments) && c.payments.length) return c.payments;
  if (Array.isArray(c?.manualPayments) && c.manualPayments.length) {
    return c.manualPayments.map((p, i) => ({
      ...p,
      number: p.number || i + 1,
      dueDate: p.dueDate || p.date || '',
    }));
  }
  if (Array.isArray(c?.paymentSchedule)) return c.paymentSchedule;
  return [];
}

function fmtAmount(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) && n ? `${n.toLocaleString('en-US')} SAR` : '';
}

// v2.3.154: التنبيه يطلع كبطاقة ملونة (صورة) + النص كتعليق. لو تعذر رسم/إرسال الصورة يرجع للنص العادي.
const { renderCard } = require('./card');
async function sendWhatsApp(message, type) {
  try {
    const png = renderCard(message, type);
    if (png) {
      const shardM = String(GREEN_API_ID_INSTANCE).slice(0, 4);
      const form = new FormData();
      form.append('chatId', GREEN_API_GROUP_ID);
      form.append('caption', message);
      form.append('file', new Blob([png], { type: 'image/png' }), 'hatem-alert.png');
      const r = await fetch(`https://${shardM}.media.greenapi.com/waInstance${GREEN_API_ID_INSTANCE}/sendFileByUpload/${GREEN_API_TOKEN}`, { method: 'POST', body: form });
      const b = await r.text();
      if (r.ok) { console.log('WhatsApp card sent:', b); return; }
      console.warn('Card send failed, falling back to text:', r.status, b);
    }
  } catch (e) { console.warn('Card render/send error, falling back to text:', e.message); }
  return sendWhatsAppText(message);
}

async function sendWhatsAppText(message) {
  const shard = String(GREEN_API_ID_INSTANCE).slice(0, 4);
  const url = `https://${shard}.api.greenapi.com/waInstance${GREEN_API_ID_INSTANCE}/sendMessage/${GREEN_API_TOKEN}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chatId: GREEN_API_GROUP_ID, message }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Green API ${res.status}: ${body}`);
  console.log('WhatsApp sent:', body);
}

function safeKey(s) {
  return String(s).replace(/[.#$\[\]/]/g, '_');
}

async function sendOnce(eventKey, message, meta = {}) {
  const ref = db.ref(`notificationLog/${safeKey(eventKey)}`);
  const snap = await ref.once('value');
  if (snap.exists()) {
    console.log('Already sent, skipping:', eventKey);
    return false;
  }

  await sendWhatsApp(message, meta.type);
  await ref.set({
    sentAt: admin.database.ServerValue.TIMESTAMP,
    sentDate: todayRiyadhISO(),
    ...meta,
  });
  return true;
}

function visitMessage(c, cid, visit, index, total, days) {
  let number = visit?.number || index + 1;
  // v2.3.154: عميل متعدد الفروع — رقم الزيارة وإجماليها داخل الفرع نفسه + اسم الفرع
  if (visit?.siteId && Array.isArray(c?.sites) && c.sites.length > 1) {
    const same = visitsOf(c).filter(v => v && String(v.siteId || 'main') === String(visit.siteId));
    number = same.indexOf(visit) + 1; total = same.length;
    const site = c.sites.find(s => String(s.id) === String(visit.siteId));
    if (site) return withBranchLabel(c, [
      '🔔 زيارة غدًا / Visit Tomorrow',
      `👤 العميل / Customer: ${clientName(c)}`,
      `🏢 الفرع / Site: ${site.name}`,
      `📄 العقد / Contract: #${cid}`,
      `📅 الزيارة / Visit: ${number} / ${total}`,
      `🗓️ الموعد / Date: ${String(visit?.date || visit?.scheduledVisitDate || '').slice(0, 10)}`,
      '⏰ غدًا / Tomorrow',
    ]).join('\n');
  }
  const date = String(visit?.date || visit?.scheduledVisitDate || '').slice(0, 10);
  return withBranchLabel(c, [
    '🔔 زيارة غدًا / Visit Tomorrow',
    `👤 العميل / Customer: ${clientName(c)}`,
    `📄 العقد / Contract: #${cid}`,
    `📅 الزيارة / Visit: ${number} / ${total}`,
    `🗓️ الموعد / Date: ${date}`,
    '⏰ غدًا / Tomorrow',
  ]).join('\n');
}

function contractMessage(c, cid, end, days) {
  if (days === 15) {
    return withBranchLabel(c, [
      '📄 اقتراب انتهاء العقد / Contract Expiry',
      `👤 العميل / Customer: ${clientName(c)}`,
      `📄 العقد / Contract: #${cid}`,
      `🗓️ الانتهاء / Expiry: ${end}`,
      '⏳ المتبقي / Remaining: 15 Days',
    ]).join('\n');
  }
  return withBranchLabel(c, [
    '⚠️ العقد منتهي / Contract Expired',
    `👤 العميل / Customer: ${clientName(c)}`,
    `📄 العقد / Contract: #${cid}`,
    `🗓️ الانتهاء / Expired: ${end}`,
    '⏱️ منذ / Since: 1 Day',
  ]).join('\n');
}

function paymentMessage(c, cid, p, index, overdueDays) {
  const no = p?.number || index + 1;
  const due = String(p?.dueDate || p?.date || p?.paymentDate || p?.scheduledDate || '').slice(0, 10);
  const amount = fmtAmount(p?.amount ?? p?.value ?? p?.paymentAmount);
  return withBranchLabel(c, [
    '💳 دفعة متأخرة / Overdue Payment',
    `👤 العميل / Customer: ${clientName(c)}`,
    `📄 العقد / Contract: #${cid}`,
    `💰 الدفعة / Payment: #${no}${amount ? ` — ${amount}` : ''}`,
    `🗓️ الاستحقاق / Due: ${due}`,
    `⏱️ التأخير / Overdue: ${overdueDays} Days`,
  ]).join('\n');
}

// v2.3.95: Atomic claim via REST conditional update (ETag / If-Match), NOT via the Admin SDK's
// ref.transaction(). Evidence gathered on 2026-10-09: a queue item created 2026-10-02 stayed at
// status "pending" in the live database across many separate, non-overlapping workflow runs
// (scheduled + manual), yet every single run logged "[WA-QUEUE] Already claimed" for it. That
// rules out a real concurrent writer. The remaining explanation is that ref.transaction()'s
// internal sync-tree does not reliably settle inside a short-lived process like a GitHub Actions
// job (~20s runtime), causing it to report committed:false even when the precondition (status
// === 'pending') genuinely holds. This replacement keeps the EXACT SAME atomic guarantee
// (the write only succeeds if nobody changed the item since we read it) using Firebase's REST
// API ETag mechanism, which does not depend on that sync tree. No duplicate-protection is
// removed or weakened.
let cachedAccessToken = null;
async function getAccessToken() {
  if (cachedAccessToken) return cachedAccessToken;
  const token = await admin.app().options.credential.getAccessToken();
  cachedAccessToken = token.access_token;
  return cachedAccessToken;
}

async function claimQueueItem(key) {
  const accessToken = await getAccessToken();
  const base = `${DATABASE_URL}/whatsappNotificationQueue/${encodeURIComponent(key)}.json`;

  const getRes = await fetch(`${base}?access_token=${accessToken}`, {
    headers: { 'X-Firebase-ETag': 'true' }
  });
  if (!getRes.ok) {
    throw new Error(`Claim GET failed ${getRes.status}`);
  }
  const etag = getRes.headers.get('ETag');
  const liveData = await getRes.json();

  if (!liveData || String(liveData.status || 'pending').toLowerCase() !== 'pending') {
    return { committed: false, snapshot: liveData };
  }

  const updated = { ...liveData, status: 'sending', processingStartedAt: Date.now() };

  const putRes = await fetch(`${base}?access_token=${accessToken}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': etag },
    body: JSON.stringify(updated)
  });

  if (putRes.status === 412) {
    // Precondition failed: another process genuinely changed this item between our GET and PUT.
    // Correctly rejected — this is the real race case, not the false-abort bug we're fixing.
    return { committed: false, snapshot: null };
  }
  if (!putRes.ok) {
    const text = await putRes.text().catch(() => '');
    throw new Error(`Claim PUT failed ${putRes.status}: ${text.slice(0, 200)}`);
  }

  return { committed: true, snapshot: updated };
}

// Process immediate notifications queued by v2.3.94 in Firebase.
// The public HTML writes only the message/event metadata; Green API credentials stay here on the server.
async function processWhatsAppNotificationQueue() {
  const queue = db.ref('whatsappNotificationQueue');
  const snap = await queue.once('value');
  const raw = snap.val() || {};

  const entries = Array.isArray(raw)
    ? raw.map((item, i) => [String(i), item]).filter(([, item]) => item)
    : Object.entries(raw).filter(([, item]) => item);

  console.log('[WA-QUEUE] Total items:', entries.length);

  console.log('[WA-CONFIG]', {
    instanceConfigured: Boolean(GREEN_API_ID_INSTANCE),
    tokenConfigured: Boolean(GREEN_API_TOKEN),
    groupConfigured: Boolean(GREEN_API_GROUP_ID)
  });

  let sent = 0;
  let attempted = 0;

  for (const [key, item] of entries) {
    if (!item) continue;

    const status = String(item.status || 'pending').toLowerCase();

    console.log('[WA-QUEUE] Item:', {
      key,
      status,
      type: item.type || 'general',
      eventKey: item.eventKey || ''
    });

    // Do not automatically retry failed or sending items:
    // their delivery outcome may be uncertain.
    if (status !== 'pending') {
      console.log('[WA-QUEUE] Skipped:', key, status);
      continue;
    }

    const message = String(item.message || '').trim();

    if (!message) {
      await queue.child(key).update({
        status: 'failed',
        error: 'Missing message',
        failedAt: admin.database.ServerValue.TIMESTAMP
      });

      console.error('[WA-QUEUE] Missing message:', key);
      continue;
    }

    const itemRef = queue.child(key);

    let claim;
    try {
      claim = await claimQueueItem(key);
    } catch (err) {
      console.error('[WA-QUEUE] Claim error:', key, String(err && err.message ? err.message : err));
      continue;
    }

    if (!claim.committed) {
      console.log('[WA-QUEUE] Already claimed:', key, 'current:', JSON.stringify(claim.snapshot || null));
      continue;
    }

    attempted++;

    console.log('[WA-QUEUE] Sending:', key);

    try {
      await sendWhatsApp(message, (typeof item !== 'undefined' && item && item.type) || '');

      await itemRef.update({
        status: 'sent',
        sentAt: admin.database.ServerValue.TIMESTAMP,
        sentDate: todayRiyadhISO(),
        error: null
      });

      sent++;

      console.log('[WA-QUEUE] SUCCESS:', key);

    } catch (err) {
      const errorText = String(
        err && err.message ? err.message : err
      ).slice(0, 500);

      await itemRef.update({
        status: 'failed',
        failedAt: admin.database.ServerValue.TIMESTAMP,
        error: errorText
      });

      console.error('[WA-QUEUE] FAILED:', key, errorText);
    }
  }

  console.log('[WA-QUEUE] FINAL RESULT:', {
    total: entries.length,
    attempted,
    sent
  });

  return sent;
}

async function main() {
  const today = todayRiyadhISO();
  console.log('Saudi date:', today);

  const snap = await db.ref('clients').once('value');
  const raw = snap.val() || {};
  const entries = Array.isArray(raw)
    ? raw.map((c, i) => [String(i), c]).filter(([, c]) => c)
    : Object.entries(raw).filter(([, c]) => c);

  // First send immediate notifications created by the web app (emergency, complaint, payment receipt, etc.).
  let sent = await processWhatsAppNotificationQueue();

  // v2.3.96: frequent queue-only runs (every ~5 min) send only the immediate notifications.
  // The daily reminders (visits/contracts/payments) stay on the 08:00 Saudi run.
  if (process.env.QUEUE_ONLY === 'true') {
    console.log(`Queue-only run complete. Sent ${sent} notification(s).`);
    return;
  }

  for (const [key, c] of entries) {
    const cid = clientId(c, key);

    // 1) Scheduled visits: one reminder, 1 day before.
    const visits = visitsOf(c);
    for (let i = 0; i < visits.length; i++) {
      const v = visits[i];
      if (!v || isCompletedVisit(v)) continue;
      const date = String(v.date || v.scheduledVisitDate || '').slice(0, 10);
      const days = diffDays(date, today);
      if (days !== 1) continue; // v2.3.104: تنبيه واحد فقط قبل الزيارة بيوم
      const eventKey = `visit_${cid}_${v.id || i + 1}_${date}_d${days}`;
      if (await sendOnce(eventKey, visitMessage(c, cid, v, i, visits.length, days), { type: 'visit', clientId: cid, date, days })) sent++;
    }

    // 2) Contract: 15 days before, and one day after expiration.
    const end = contractEnd(c);
    const contractDays = diffDays(end, today);
    if (contractDays === 15 || contractDays === -1) {
      const eventKey = `contract_${cid}_${end}_${contractDays === 15 ? 'd15' : 'expired_d1'}`;
      if (await sendOnce(eventKey, contractMessage(c, cid, end, contractDays), { type: 'contract', clientId: cid, endDate: end, days: contractDays })) sent++;
    }

    // 3) Payment: becomes overdue after 3 full days. Send once when it first qualifies.
    const payments = paymentsOf(c);
    for (let i = 0; i < payments.length; i++) {
      const p = payments[i];
      if (!p || isPaid(p)) continue;
      const due = String(p.dueDate || p.date || p.paymentDate || p.scheduledDate || '').slice(0, 10);
      const daysUntilDue = diffDays(due, today);
      if (daysUntilDue === null) continue;
      const overdueDays = -daysUntilDue;
      if (overdueDays < 3) continue;
      const paymentNo = p.number || i + 1;
      const eventKey = `payment_${cid}_${paymentNo}_${due}_overdue3`;
      if (await sendOnce(eventKey, paymentMessage(c, cid, p, i, overdueDays), { type: 'payment', clientId: cid, paymentNumber: paymentNo, dueDate: due, overdueDays })) sent++;
    }
  }

  console.log(`Done. Sent ${sent} notification(s).`);
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
