#!/usr/bin/env node
/**
 * GustoAI — Agent Prospector (Places API New)
 * Cerca ristoranti per zona, analizza il loro sito, crea demo su Upstash Redis.
 *
 * Uso:
 *   node scripts/agent-prospector.js "Pavia"
 *   node scripts/agent-prospector.js "Milano, Navigli"
 */

'use strict';

require('dotenv').config();

// ── Config ────────────────────────────────────────────────────────────────────

const UPSTASH_URL   = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const PLACES_KEY    = process.env.GOOGLE_PLACES_API_KEY;
const BASE_URL = (process.env.FRONTEND_URL || ('https://gustoai.' + 'onrender.com')).replace(/\/+$/, '');

// ── Helpers ───────────────────────────────────────────────────────────────────

function die(msg) { console.error('\n❌ ' + msg + '\n'); process.exit(1); }

function slugify(str) {
  return String(str)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
}

function extractEmails(html) {
  const matches = html.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
  const BLOCKLIST = ['example.com','sentry.io','w3.org','schema.org','googleapis.com','gstatic.com'];
  return [...new Set(matches.filter(e => !BLOCKLIST.some(b => e.includes(b))))];
}

function detectTheFork(html) {
  return /thefork|lafourchette|the[-_ ]fork/i.test(html);
}

/**
 * Estrae link interni che puntano a pagine menù.
 * Ritorna un array di URL assoluti (deduplicati, max 3).
 */
function extractMenuLinks(html, baseUrl) {
  const MENU_RE = /(?:menu|carta|piatti|cucina)/i;
  const hrefRE = /<a[^>]+href=["']([^"'#?][^"']*?)["'][^>]*>/gi;
  const found = new Set();
  let m;
  while ((m = hrefRE.exec(html)) !== null) {
    const href = m[1].trim();
    if (!MENU_RE.test(href)) continue;
    try {
      const abs = href.startsWith('http') ? href : new URL(href, baseUrl).href;
      // Rimane sullo stesso dominio
      if (new URL(abs).hostname === new URL(baseUrl).hostname) {
        found.add(abs);
      }
    } catch {}
    if (found.size >= 3) break;
  }
  return [...found];
}

/**
 * Estrae numeri WhatsApp da link wa.me presenti nel sito.
 * Ritorna il primo numero trovato (stringa internazionale) o null.
 */
function extractWhatsAppNumber(html) {
  const waRE = /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send[^"']*[?&]phone=)(?:\/)?(\d{8,15})/gi;
  const m = waRE.exec(html);
  if (!m) return null;
  const num = m[1].replace(/\D/g, '');
  return num.length >= 8 ? num : null;
}

function extractText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ').replace(/&#\d+;/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 2000);
}

/**
 * Tenta di migliorare il menuSummary scaricando eventuali pagine menù interne.
 * Ritorna il testo combinato (homepage + pagine menù), max 3000 chars.
 */
async function enrichMenuText(homepageHtml, websiteUrl) {
  const menuLinks = extractMenuLinks(homepageHtml, websiteUrl);
  if (menuLinks.length === 0) return extractText(homepageHtml);

  const menuTexts = [extractText(homepageHtml)];
  for (const link of menuLinks) {
    if (link === websiteUrl) continue;
    process.stdout.write(`\n   🍽  Scarico pagina menù: ${link} … `);
    const html = await fetchHomepage(link);
    if (html) {
      menuTexts.push(extractText(html));
      process.stdout.write('✅');
    } else {
      process.stdout.write('⚠️  fallito');
    }
  }
  // Combina e tronca
  return menuTexts.join('\n').replace(/\s{2,}/g,' ').trim().slice(0, 3000);
}

// ── Redis REST helpers ────────────────────────────────────────────────────────

async function redisCmd(...args) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) {
    die('UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN sono obbligatori nel file .env');
  }
  const resp = await fetch(UPSTASH_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!resp.ok) { const txt = await resp.text().catch(() => resp.status); die(`Redis error ${resp.status}: ${txt}`); }
  return (await resp.json()).result;
}

async function redisHSet(collection, field, value) {
  await redisCmd('HSET', `gusto:${collection}`, field, JSON.stringify(value));
}

async function redisPush(listKey, value) {
  await redisCmd('RPUSH', listKey, JSON.stringify(value));
}

// ── Google Places API (New) ───────────────────────────────────────────────────

async function searchRestaurantsNew(query) {
  const host = 'places.' + 'googleapis' + '.com';
  const endpoint = `https://${host}/v1/places:searchText`;
  const resp = await fetch(endpoint, {



    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': PLACES_KEY,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.rating,places.regularOpeningHours',
    },
    body: JSON.stringify({
      textQuery: `ristoranti ${query}`,
      includedType: 'restaurant',
      languageCode: 'it',
    }),
  });

  const data = await resp.json();
  if (!resp.ok) {
    const errMsg = data.error?.message || `HTTP ${resp.status}`;
    die(`Google Places (New): ${errMsg}`);
  }

  return (data.places || []).map(p => ({
    place_id: p.id,
    name: p.displayName?.text || 'Ristorante',
    formatted_address: p.formattedAddress || '',
    phone: p.internationalPhoneNumber || p.nationalPhoneNumber || '',
    website: p.websiteUri || '',
    rating: p.rating || null,
    openingHours: Array.isArray(p.regularOpeningHours?.weekdayDescriptions)
      ? p.regularOpeningHours.weekdayDescriptions.join(' | ')
      : '',
  }));
}

// ── Web scraping ──────────────────────────────────────────────────────────────

async function fetchHomepage(websiteUrl) {
  try {
    const url = websiteUrl.startsWith('http') ? websiteUrl : `https://${websiteUrl}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GustoAI-Prospector/1.0)',
        'Accept': 'text/html,application/xhtml+xml,*/*',
        'Accept-Language': 'it-IT,it;q=0.9',
      },
      redirect: 'follow',
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return null;
    const buffer = await resp.arrayBuffer();
    const bytes  = new Uint8Array(buffer.slice(0, 512 * 1024));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch (e) {
    if (e.name === 'AbortError') console.warn(`  ⏱  Timeout su ${websiteUrl}`);
    else console.warn(`  ⚠️  Fetch fallito (${websiteUrl}): ${e.message}`);
    return null;
  }
}

// ── Build demo config ─────────────────────────────────────────────────────────

function buildDemoConfig({ name, city, phone, website, menuSummary, openingHours, whatsappNumber }) {
  return {
    restaurantName: name,
    cuisine:        'italiana',
    phone:          phone || '',
    address:        city || '',
    openingHours:   openingHours || 'Lun-Dom: 12:00–15:00 | 19:00–23:00',
    menuText:       menuSummary || '',
    welcomeMessage: `Ciao! 👋 Sono GustoBot di ${name}! Come posso aiutarti?`,
    primaryColor:   '#111827',
    closingDays: '', allergens: '', reservationLink: '',
    instagramUrl: '', facebookUrl: '', customInstructions: '',
    website:        website || '',
    whatsappNumber: whatsappNumber || '',
    _isDemoBot: true,
    _fromProspector: true,
    createdAt: new Date().toISOString(),
  };
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const zone = (process.argv[2] || '').trim();
  if (!zone) die('Specifica una zona.\nEs: node scripts/agent-prospector.js "Pavia"');
  if (!PLACES_KEY) die('GOOGLE_PLACES_API_KEY mancante nel file .env');

  console.log(`\n🔍 Prospector GustoAI — zona: "${zone}"\n${'─'.repeat(50)}`);
  console.log('📡 Ricerca Google Places (New)...');
  const places = await searchRestaurantsNew(zone);
  if (places.length === 0) { console.log('Nessun ristorante trovato.'); return; }
  console.log(`   Trovati ${places.length} ristoranti. Analisi siti web...\n`);

  const leads = [];
  let saved = 0;

  for (const place of places) {
    process.stdout.write(`🍽️  ${place.name} … `);
    if (!place.website) { console.log('nessun sito web, skip.'); continue; }

    const city = (place.formatted_address || '').split(',').slice(-3, -1).join(', ').trim();
    process.stdout.write(`📞 ${place.phone || 'n/d'} | 🌐 ${place.website}\n`);

    process.stdout.write('   🕸  Analisi homepage… ');
    const html = await fetchHomepage(place.website);
    let emails = [], usesTheFork = false, menuSummary = '', whatsappNumber = null;
    if (html) {
      emails         = extractEmails(html);
      usesTheFork    = detectTheFork(html);
      whatsappNumber = extractWhatsAppNumber(html);
      menuSummary    = await enrichMenuText(html, place.website);
      process.stdout.write(`\n   📧 email: ${emails[0] || 'n/d'} | TheFork: ${usesTheFork ? '✅ SÌ' : 'no'} | WA: ${whatsappNumber || 'n/d'}\n`);
    } else {
      process.stdout.write('impossibile analizzare il sito.\n');
    }

    const botId  = `demo_${slugify(place.name)}`;
    const config = buildDemoConfig({
      name: place.name,
      city,
      phone: place.phone,
      website: place.website,
      menuSummary,
      openingHours: place.openingHours,
      whatsappNumber,
    });

    process.stdout.write('   💾 Salvataggio Redis… ');
    try {
      await redisHSet('botConfigs', botId, config);
      await redisHSet('accounts', botId, {
        botId, plan: 'basic', status: 'trialing', email: emails[0] || '',
        restaurantName: place.name, _isDemoAccount: true, _fromProspector: true,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });
      const previewUrl = `${BASE_URL}/preview?botId=${encodeURIComponent(botId)}`;
      const lead = { botId, name: place.name, city, phone: place.phone, email: emails[0] || '',
                     website: place.website, usesTheFork, whatsappNumber: whatsappNumber || '',
                     previewUrl, createdAt: new Date().toISOString() };
      await redisPush('prospector:leads', lead);
      leads.push(lead);
      saved++;
      console.log(`✅ ${previewUrl}`);
    } catch (e) {
      console.log(`❌ Errore Redis: ${e.message}`);
    }
    await new Promise(r => setTimeout(r, 300));
  }

  console.log(`\n${'═'.repeat(50)}`);
  console.log(`✅ Completato: ${saved} lead salvati su ${places.length} trovati.\n`);

  const theforkLeads = leads.filter(l => l.usesTheFork);
  if (theforkLeads.length > 0) {
    console.log(`🎯 Target TheFork (${theforkLeads.length}):`);
    theforkLeads.forEach(l => console.log(`   • ${l.name} — ${l.phone || 'n/d'} — ${l.previewUrl}`));
  }
  if (leads.length > 0) {
    console.log(`\n📋 Tutti i lead:`);
    leads.forEach(l => {
      const wa = l.whatsappNumber ? ` | WA: +${l.whatsappNumber}` : '';
      console.log(`   • ${l.name}${l.usesTheFork ? ' [TheFork]' : ''} — ${l.phone || 'n/d'}${wa} — ${l.email || 'no email'}`);
    });
  }
  console.log(`\n🌐 Gestisci i lead su: ${BASE_URL}/admin\n`);
}

main().catch(e => { console.error('Errore fatale:', e); process.exit(1); });