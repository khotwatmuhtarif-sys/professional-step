// v2.3.154: بطاقات تنبيهات حاتم (صورة ملونة) — أحمر: طوارئ/شكاوى، أزرق: تذكير/تحديث، أبيض: رفع تقرير.
// تحوّل نص التنبيه (سطور "رمز عربي / English: قيمة") إلى بطاقة PNG مختصرة عربي + إنجليزي.
const path = require('path');
let Resvg = null;
try { ({ Resvg } = require('@resvg/resvg-js')); } catch (e) { Resvg = null; }

const THEMES = {
  red:   { bg: '#B3261E', bg2: '#7F1A15', head: '#FFFFFF', label: '#B3261E', text: '#2B0F0D', badge: '#FFDAD6', badgeText: '#7F1A15', robot: '#FFFFFF', eye: '#B3261E', badgeAr: 'عاجل', badgeEn: 'URGENT' },
  blue:  { bg: '#1A3350', bg2: '#336699', head: '#FFFFFF', label: '#336699', text: '#10233A', badge: '#D6E6F7', badgeText: '#1A3350', robot: '#FFFFFF', eye: '#1A3350', badgeAr: 'تذكير', badgeEn: 'REMINDER' },
  white: { bg: '#FFFFFF', bg2: '#F3F7EF', head: '#1A3350', label: '#5E8A1E', text: '#1A3350', badge: '#E8F3D6', badgeText: '#3F6212', robot: '#1A3350', eye: '#FFFFFF', badgeAr: 'تقرير', badgeEn: 'REPORT' },
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
const clean = s => String(s || '').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}]/gu, '').replace(/\*/g, '').trim();
const fit = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/* يحلل نص الرسالة إلى عنوان + فرع + صفوف */
function parseMessage(message) {
  const lines = String(message || '').split('\n').map(clean).filter(Boolean);
  let titleAr = '', titleEn = '', branch = '';
  const rows = [];
  for (const ln of lines) {
    if (/\|/.test(ln) && /فرع|Branch/i.test(ln) && !branch) { branch = ln; continue; }
    const ci = ln.indexOf(':');
    if (ci > 0 && ci < 40) {
      const lab = ln.slice(0, ci).trim(), val = ln.slice(ci + 1).trim();
      const [ar, en] = lab.split(/\s*[\/|]\s*/);
      if (val) { rows.push({ ar: ar || lab, en: en || '', val }); continue; }
    }
    const [ar, en] = ln.split(/\s*[\/|]\s*/);
    if (!titleAr) { titleAr = ar; titleEn = en || ''; }
    else if (rows.length < 7) rows.push({ ar, en: en || '', val: '', note: true });
  }
  return { titleAr, titleEn, branch, rows: rows.slice(0, 6) };
}

function robot(x, y, s, color, eye) {
  return `<g transform="translate(${x},${y}) scale(${s})">
    <line x1="50" y1="8" x2="50" y2="22" stroke="${color}" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="7" r="6" fill="#8AB53A"/>
    <rect x="14" y="22" width="72" height="58" rx="16" fill="${color}"/><rect x="4" y="40" width="10" height="22" rx="4" fill="${color}"/><rect x="86" y="40" width="10" height="22" rx="4" fill="${color}"/>
    <circle cx="36" cy="48" r="9" fill="${eye}"/><circle cx="64" cy="48" r="9" fill="${eye}"/><circle cx="36" cy="48" r="4" fill="${color}"/><circle cx="64" cy="48" r="4" fill="${color}"/>
    <rect x="34" y="64" width="32" height="6" rx="3" fill="${eye}"/></g>`;
}

function cardSVG(theme, p) {
  const t = THEMES[theme] || THEMES.white, W = 760, rowH = 50, top = 132 + (p.branch ? 30 : 0);
  const H = top + p.rows.length * rowH + 44;
  const white = theme === 'white';
  const rows = p.rows.map((r, i) => {
    const y = top + i * rowH + 34;
    if (r.note) return `<text x="${W - 46}" y="${y}" text-anchor="end" font-size="23" font-weight="700" fill="${t.label}">${esc(fit(r.ar, 30))}</text>${r.en ? `<text x="46" y="${y}" font-size="19" fill="${t.label}">${esc(fit(r.en, 30))}</text>` : ''}`;
    return `${i ? `<line x1="46" x2="${W - 46}" y1="${y - 34}" y2="${y - 34}" stroke="#E6EAF0" stroke-width="1.5"/>` : ''}
      <text x="${W - 46}" y="${y}" text-anchor="end" font-size="20" font-weight="700" fill="${t.label}">${esc(r.ar)}</text>
      <text x="${W - 46 - 14 - r.ar.length * 11}" y="${y}" text-anchor="end" font-size="23" fill="${t.text}" font-weight="${i === 0 ? 700 : 400}">${esc(fit(r.val, 34))}</text>
      ${r.en ? `<text x="46" y="${y}" font-size="17" fill="${t.label}" opacity="0.75">${esc(r.en)}</text>` : ''}`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="IBM Plex Sans Arabic">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.bg}"/><stop offset="1" stop-color="${t.bg2}"/></linearGradient></defs>
  <rect width="${W}" height="${H}" rx="28" fill="url(#g)"/>
  ${white ? `<rect x="1.5" y="1.5" width="${W - 3}" height="${H - 3}" rx="27" fill="none" stroke="#D5DED0" stroke-width="3"/><rect width="${W}" height="10" rx="5" fill="#8AB53A"/>` : ''}
  ${robot(26, 22, 0.78, t.robot, t.eye)}
  <rect x="112" y="40" width="190" height="34" rx="17" fill="${t.badge}"/>
  <text x="290" y="64" text-anchor="end" font-size="18" font-weight="700" fill="${t.badgeText}">${t.badgeAr}</text>
  <text x="126" y="63" font-size="15" font-weight="700" fill="${t.badgeText}">${t.badgeEn}</text>
  <text x="${W - 30}" y="52" text-anchor="end" font-size="31" font-weight="700" fill="${t.head}">${esc(fit(p.titleAr, 26))}</text>
  <text x="${W - 30}" y="86" text-anchor="end" font-size="20" fill="${t.head}" opacity="0.9">${esc(fit(p.titleEn, 40))}</text>
  ${p.branch ? `<text x="${W - 30}" y="118" text-anchor="end" font-size="19" font-weight="700" fill="${t.head}" opacity="0.95">${esc(p.branch)}</text>` : ''}
  <rect x="22" y="${top - 6}" width="${W - 44}" height="${p.rows.length * rowH + 22}" rx="18" fill="#FFFFFF" ${white ? 'stroke="#E1E7DC" stroke-width="2"' : ''}/>
  ${rows}
</svg>`;
}

function themeFor(type, message) {
  const s = String(type || '') + ' ' + String(message || '').slice(0, 80);
  if (/emergency|complaint|طوارئ|شكوى/i.test(s)) return 'red';
  if (/visit_report|report|تقرير/i.test(s)) return 'white';
  return 'blue';
}

function renderCard(message, type) {
  if (!Resvg) return null;
  const p = parseMessage(message);
  if (!p.titleAr || !p.rows.length) return null;
  const fonts = ['plex-arabic-400.ttf', 'plex-arabic-700.ttf', 'plex-latin-400.ttf', 'plex-latin-700.ttf'].map(f => path.join(__dirname, 'fonts', f));
  const svg = cardSVG(themeFor(type, message), p);
  return new Resvg(svg, { font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: 'IBM Plex Sans Arabic' }, fitTo: { mode: 'width', value: 760 } }).render().asPng();
}

module.exports = { renderCard, parseMessage, themeFor, cardSVG };
