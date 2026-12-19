/**
 * Store con doppio backend:
 *  - Upstash Redis (REST API, nessun pacchetto) se UPSTASH_REDIS_REST_URL è impostata
 *  - JSON file locale come fallback (sviluppo / ambienti senza Redis)
 *
 * Collezioni: accounts (per botId), leads (per email), botConfigs (per botId).
 *
 * L'API pubblica è identica: get / set / update / find / all.
 * Le operazioni Redis sono tutte await; per mantenere la compatibilità con il
 * codice chiamante sincrono, si usa una coda in-memory: ogni scrittura aggiorna
 * prima il db locale (risposta immediata) e poi persiste su Redis in background.
 */
const fs   = require('fs');
const path = require('path');

// ── Configurazione ────────────────────────────────────────────────────────────

const UPSTASH_URL   = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const USE_REDIS     = Boolean(UPSTASH_URL && UPSTASH_TOKEN);

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');
const DB_FILE  = path.join(DATA_DIR, 'db.json');

const EMPTY_DB = { accounts: {}, leads: {}, botConfigs: {} };

// ── In-memory cache (fonte di verità per le letture sincrone) ─────────────────

let db = null;
let redisReady = false;   // true dopo il primo fetch completo da Redis
let loadPromise = null;   // evita fetch paralleli all'avvio

// ── File JSON (fallback / locale) ─────────────────────────────────────────────

function loadFile() {
  if (db) return db;
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    db = { ...EMPTY_DB, ...JSON.parse(raw) };
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('Store: db.json illeggibile, riparto vuoto:', e.message);
    db = JSON.parse(JSON.stringify(EMPTY_DB));
  }
  return db;
}

function saveFile() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) {
    console.error('Store: errore salvataggio file:', e.message);
  }
}

// ── Upstash Redis REST helpers ────────────────────────────────────────────────
// Upstash REST: POST /pipeline   body: [[cmd, ...args], ...]
// oppure        GET  /get/<key>
// oppure        POST con body JSON ['SET', key, value]

async function redisCmd(...args) {
  const resp = await fetch(`${UPSTASH_URL}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!resp.ok) throw new Error(`Redis ${resp.status}: ${await resp.text()}`);
  const json = await resp.json();
  return json.result;
}

// Chiave Redis per ogni collezione → 1 hash per collezione
function redisKey(collection) {
  return `gusto:${collection}`;
}

/**
 * Carica l'intero hash di una collezione da Redis e aggiorna la cache locale.
 * Chiamato una sola volta all'avvio per ogni collezione.
 */
async function hydrateFromRedis() {
  if (!USE_REDIS) return;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      loadFile(); // inizializza db con file locale (può essere vuoto)
      const collections = Object.keys(EMPTY_DB);
      await Promise.all(collections.map(async (col) => {
        const result = await redisCmd('HGETALL', redisKey(col));
        // HGETALL ritorna null se la chiave non esiste, o un oggetto {field: value}
        if (result && typeof result === 'object') {
          for (const [field, raw] of Object.entries(result)) {
            try { db[col][field] = JSON.parse(raw); } catch { /* skip corrupted */ }
          }
        }
      }));
      redisReady = true;
      console.log('✅ Store: sincronizzato da Upstash Redis');
    } catch (e) {
      console.warn('⚠️  Store: Upstash non raggiungibile, uso file locale:', e.message);
    }
  })();

  return loadPromise;
}

// Avvia la sincronizzazione in background senza bloccare il boot del server
if (USE_REDIS) {
  hydrateFromRedis().catch(() => {});
}

// ── Scrittura Redis in background (fire-and-forget) ───────────────────────────

function persistToRedis(collection, key, value) {
  if (!USE_REDIS) return;
  if (value === null || value === undefined) {
    // Cancella il campo dall'hash Redis
    redisCmd('HDEL', redisKey(collection), key)
      .catch(e => console.warn(`Store: Redis HDEL ${collection}/${key} fallito:`, e.message));
  } else {
    redisCmd('HSET', redisKey(collection), key, JSON.stringify(value))
      .catch(e => console.warn(`Store: Redis HSET ${collection}/${key} fallito:`, e.message));
  }
}

// ── API pubblica (compatibile con il codice precedente) ───────────────────────

function load() {
  if (!db) loadFile();
  return db;
}

function get(collection, key) {
  return load()[collection][key] || null;
}

async function getAsync(collection, key) {
  const cached = get(collection, key);
  if (cached) return cached;
  if (!USE_REDIS) return null;
  try {
    const raw = await redisCmd('HGET', redisKey(collection), key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    load()[collection][key] = parsed;
    return parsed;
  } catch (e) {
    return null;
  }
}

function set(collection, key, value) {
  load()[collection][key] = value;
  saveFile();              // scrivi su file locale (sincrono, sempre)
  persistToRedis(collection, key, value); // scrivi su Redis (asincrono)
  return value;
}

function update(collection, key, patch) {
  const current = get(collection, key) || {};
  return set(collection, key, { ...current, ...patch, updatedAt: new Date().toISOString() });
}

function find(collection, predicate) {
  return Object.values(load()[collection]).find(predicate) || null;
}

function all(collection) {
  return Object.values(load()[collection]).filter(v => v !== null && v !== undefined);
}

module.exports = { get, getAsync, set, update, find, all, DATA_DIR, hydrateFromRedis };
