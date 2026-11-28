/**
 * Builds lib/chat/knowledge.json for Super Feliz from the Pencil studio
 * website sources (PUBLIC marketing content only).
 *
 * Run from the panel root:  pnpm kb:build
 * The studio project must sit next to the panel (../studio) or be given
 * via STUDIO_DIR. The output is a static file inside the panel - the
 * panel never reads the studio folder at runtime.
 *
 * Whitelist (content data only - never .env, keys, credentials, docs/):
 *   lib/services/services.ts, lib/feliz/*.ts, lib/help/faqs/*.ts,
 *   lib/help/guides/*.ts, lib/help/contact/*.ts, lib/method/*.ts,
 *   lib/studio-care/*.ts, lib/support/pencil-support-operations.ts,
 *   lib/portfolio/*.ts, components/about/*.tsx
 */

import { readFileSync, writeFileSync, readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const panelRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const studioRoot = process.env.STUDIO_DIR || path.join(panelRoot, '..', 'studio');

const rd = (rel) => readFileSync(path.join(studioRoot, rel), 'utf-8');
const unesc = (s) =>
  s.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\n/g, ' ').replace(/\\\\/g, '\\').trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function strval(text, key) {
  let m = text.match(new RegExp(escRe(key) + ':\\s*"((?:[^"\\\\]|\\\\.)*)"'));
  if (m) return unesc(m[1]);
  m = text.match(new RegExp(escRe(key) + ":\\s*'((?:[^'\\\\]|\\\\.)*)'"));
  return m ? unesc(m[1]) : '';
}

function pairs(text, kA, kB) {
  const out = [];
  const re = new RegExp('(' + kA + '|' + kB + '):\\s*"((?:[^"\\\\]|\\\\.)*)"', 'g');
  let m;
  while ((m = re.exec(text)) !== null) out.push([m[1], unesc(m[2])]);
  return out;
}

function arrStrings(text, key) {
  const m = text.match(new RegExp(escRe(key) + ':\\s*\\[([^\\]]*)\\]', 's'));
  if (!m) return [];
  return [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => unesc(x[1]));
}

function cap(s, n = 20000) {
  s = s.replace(/[ \t]+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…';
}

function digest(text, lang) {
  const out = [];
  const seen = new Set();
  const re = /(\w+(?:En|Ar)|en|ar):\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const isEn = m[1].endsWith('En') || m[1] === 'en';
    if ((lang === 'en') !== isEn) continue;
    const v = unesc(m[2]);
    if (v.length < 2 || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return cap(out.join(' | '));
}

function faqPairs(text) {
  const out = [];
  let cur = {};
  const re = /(question|answer):\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const en = m[2].match(/en:\s*"((?:[^"\\]|\\.)*)"/);
    const ar = m[2].match(/ar:\s*"((?:[^"\\]|\\.)*)"/);
    cur[m[1]] = [en ? unesc(en[1]) : '', ar ? unesc(ar[1]) : ''];
    if (m[1] === 'answer' && cur.question) {
      out.push([cur.question, cur.answer]);
      cur = {};
    }
  }
  return out;
}

const AR_WORD = /[\u0600-\u06FF]{3,}/g;
const SVC_EXTRA = {
  'brand-identity': ['brand', 'identity', 'logo', 'براند', 'هوية', 'شعار', 'علامة'],
  'websites-platforms': ['website', 'websites', 'platform', 'site', 'موقع', 'مواقع', 'منصة', 'متجر'],
  'mobile-apps-saas': ['mobile', 'app', 'apps', 'saas', 'تطبيق', 'تطبيقات', 'موبايل', 'برنامج'],
  'business-systems': ['system', 'systems', 'crm', 'erp', 'dashboard', 'نظام', 'أنظمة', 'اعمال', 'أعمال', 'لوحة'],
  'marketing-growth': ['marketing', 'growth', 'ads', 'seo', 'تسويق', 'نمو', 'اعلانات', 'إعلانات', 'سوشيال'],
  'hosting-cloud': ['hosting', 'cloud', 'domain', 'domains', 'vps', 'server', 'email', 'استضافة', 'سحابة', 'دومين', 'نطاق', 'سيرفر', 'بريد'],
};

const servicesSrc = rd('lib/services/services.ts');
const felizSrc = rd('lib/feliz/feliz.ts');
const demoSrc = rd('lib/feliz/feliz-demo.ts');

const sections = [];
const indexEn = [];
const indexAr = [];
const marks = [...servicesSrc.matchAll(/slug:\s*"([^"]+)"/g)].map((m) => [m.index, m[1]]);
marks.forEach(([pos, slug], i) => {
  const block = servicesSrc.slice(pos, i + 1 < marks.length ? marks[i + 1][0] : servicesSrc.length);
  const build = (lang) => {
    const name = strval(block, 'name' + lang);
    const tag = strval(block, 'tagline' + lang);
    const price = strval(block, 'price' + lang);
    const lines = [tag ? `${name} — ${tag}` : name];
    if (price) lines.push('Price: ' + price);
    for (const f of ['intro' + lang, 'story' + lang, 'forWho' + lang]) {
      const v = strval(block, f);
      if (v) lines.push(v);
    }
    const deliv = arrStrings(block, 'deliverables' + lang);
    if (deliv.length) lines.push('Includes: ' + deliv.join('; '));
    const feats = [];
    const seen = new Set();
    for (const [k, v] of pairs(block, 'title' + lang, 'desc' + lang)) {
      if (k.startsWith('title') && !seen.has(v)) {
        seen.add(v);
        feats.push(v);
      }
    }
    if (feats.length) lines.push('Highlights: ' + feats.join('; '));
    const fq = pairs(block, 'q' + lang, 'a' + lang);
    const qa = [];
    for (let j = 0; j + 1 < fq.length; j += 2) qa.push('Q: ' + fq[j][1] + ' A: ' + fq[j + 1][1]);
    if (qa.length) lines.push('FAQ: ' + qa.join(' | '));
    return { text: cap(lines.filter(Boolean).join('\n')), name, tag, price };
  };
  const en = build('En');
  const ar = build('Ar');
  indexEn.push(`- ${en.name}: ${en.tag}` + (en.price ? ` (${en.price})` : ''));
  indexAr.push(`- ${ar.name}: ${ar.tag}` + (ar.price ? ` (${ar.price})` : ''));
  const kws = new Set([
    ...(SVC_EXTRA[slug] || []),
    ...slug.split('-'),
    ...[...en.name.matchAll(/[A-Za-z]{3,}/g)].map((w) => w[0].toLowerCase()),
    ...(ar.name.match(AR_WORD) || []),
  ]);
  sections.push({ id: 'service:' + slug, keywords: [...kws].sort(), en: en.text, ar: ar.text });
});

function felizBuild(lang) {
  const parts = [];
  const d = strval(felizSrc, 'desc' + lang);
  if (d) parts.push(d);
  for (const [, v] of pairs(felizSrc, 'tagline' + lang, 'role' + lang)) {
    if (!parts.includes(v)) parts.push(v);
  }
  const scopes = arrStrings(felizSrc, 'scope' + lang);
  if (scopes.length) parts.push('Scope: ' + scopes.join('; '));
  const pts = arrStrings(felizSrc, 'points' + lang);
  if (pts.length) parts.push('Journey: ' + pts.join('; '));
  const fq = pairs(felizSrc, 'q' + lang, 'a' + lang);
  const qa = [];
  for (let j = 0; j + 1 < fq.length; j += 2) qa.push('Q: ' + fq[j][1] + ' A: ' + fq[j + 1][1]);
  if (qa.length) parts.push('FAQ: ' + qa.join(' | '));
  const demo = digest(demoSrc, lang === 'En' ? 'en' : 'ar');
  if (demo) parts.push('Demo: ' + demo);
  return cap(parts.join('\n'));
}
sections.push({
  id: 'feliz',
  keywords: ['feliz', 'super feliz', 'فيليز', 'سعيد', 'assistant', 'ai', 'ذكاء', 'مساعد', 'bot', 'شات', 'مين انت', 'who are you'],
  en: felizBuild('En'),
  ar: felizBuild('Ar'),
});

function faqSection(rel, sid, extra) {
  const prs = faqPairs(rd(rel));
  const kws = new Set(extra);
  for (const [q] of prs) {
    for (const w of q[0].matchAll(/[A-Za-z]{4,}/g)) kws.add(w[0].toLowerCase());
    for (const w of q[1].match(AR_WORD) || []) kws.add(w);
  }
  return {
    id: sid,
    keywords: [...kws].sort().slice(0, 80),
    en: cap(prs.map(([q, a]) => 'Q: ' + q[0] + ' A: ' + a[0]).join('\n')),
    ar: cap(prs.map(([q, a]) => 'Q: ' + q[1] + ' A: ' + a[1]).join('\n')),
  };
}
sections.push(faqSection('lib/help/faqs/pencil-faq-practice.ts', 'faq:practice', ['faq', 'process', 'work', 'شغل', 'عملية', 'ازاي', 'إزاي', 'how']));
sections.push(faqSection('lib/help/faqs/pencil-faq-editorial.ts', 'faq:editorial', ['faq', 'pencil', 'company', 'شركة', 'مين', 'about', 'who']));

const GENERIC = [
  ['method', 'lib/method/method-content.ts', ['method', 'process', 'workflow', 'طريقة', 'منهجية', 'خطوات', 'ازاي بتشتغلوا', 'how do you work']],
  ['studio-care', 'lib/studio-care/studio-care-content.ts', ['care', 'maintenance', 'support plan', 'صيانة', 'رعاية', 'باقة دعم', 'after launch', 'بعد الاطلاق']],
  ['support', 'lib/support/pencil-support-operations.ts', ['support', 'help', 'دعم', 'مساعدة', 'مشكلة', 'issue', 'ticket']],
  ['guides', 'lib/help/guides/pencil-playbooks.ts', ['guide', 'playbook', 'how to', 'دليل', 'شرح', 'ازاي', 'إزاي']],
  ['guides-production', 'lib/help/guides/pencil-playbooks-production.ts', ['guide', 'production', 'launch', 'اطلاق', 'إطلاق', 'نشر']],
  ['contact', 'lib/help/contact/pencil-contact-intents.ts', ['contact', 'تواصل', 'اتصال', 'كلمونا', 'reach', 'phone', 'email']],
  ['portfolio', 'lib/portfolio/portfolio-content.ts', ['portfolio', 'projects', 'work', 'مشاريع', 'اعمال', 'أعمال', 'سابقة اعمال', 'clients work']],
];
for (const [sid, rel, kws] of GENERIC) {
  const src = rd(rel);
  sections.push({ id: sid, keywords: kws, en: digest(src, 'en'), ar: digest(src, 'ar') });
}

const aboutDir = path.join(studioRoot, 'components/about');
const aboutFiles = readdirSync(aboutDir).filter((f) => f.endsWith('.tsx')).sort();
const aboutEn = [];
const aboutAr = [];
for (const f of aboutFiles) {
  const src = rd('components/about/' + f);
  aboutEn.push(digest(src, 'en'));
  aboutAr.push(digest(src, 'ar'));
  for (const m of src.matchAll(/>([^<>{}]{30,})</g)) aboutEn.push(unesc(m[1]));
}
sections.push({
  id: 'about',
  keywords: ['about', 'pencil', 'مين', 'شركة', 'story', 'قصة', 'who', 'company', 'تعريف'],
  en: cap(aboutEn.filter(Boolean).join('\n')),
  ar: cap(aboutAr.filter(Boolean).join('\n')),
});

const heroSrc = rd('components/about/about-hero.tsx');
const heroText = [...heroSrc.matchAll(/>([^<>{}]{30,})</g)].slice(0, 5).map((m) => unesc(m[1]));
const coreEn = cap(
  'About Pencil: ' + heroText.join(' ') + '\nPencil services:\n' + indexEn.join('\n') + "\nSuper Feliz is Pencil's AI assistant.",
  3400,
);
const coreAr = cap('خدمات Pencil:\n' + indexAr.join('\n') + '\nSuper Feliz هو المساعد الذكي الخاص بـ Pencil.', 3400);

const kb = {
  builtAt: new Date().toISOString().slice(0, 10),
  generatedFrom: [
    'lib/services/services.ts', 'lib/feliz/feliz.ts', 'lib/feliz/feliz-demo.ts',
    'lib/help/faqs/pencil-faq-practice.ts', 'lib/help/faqs/pencil-faq-editorial.ts',
    'lib/help/guides/pencil-playbooks.ts', 'lib/help/guides/pencil-playbooks-production.ts',
    'lib/help/contact/pencil-contact-intents.ts', 'lib/method/method-content.ts',
    'lib/studio-care/studio-care-content.ts', 'lib/support/pencil-support-operations.ts',
    'lib/portfolio/portfolio-content.ts', 'components/about/*.tsx',
  ],
  core: { en: coreEn, ar: coreAr },
  sections,
};

const outPath = path.join(panelRoot, 'lib/chat/knowledge.json');
writeFileSync(outPath, JSON.stringify(kb, null, 1), 'utf-8');
console.log('Wrote', outPath, '-', (JSON.stringify(kb).length / 1024).toFixed(0) + 'KB,', sections.length, 'sections');
