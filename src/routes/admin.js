/**
 * Route amministratore — /api/admin
 * Protetta da ADMIN_TOKEN (header x-admin-token o query ?token=).
 * Permette di creare rapidamente bot demo personalizzati per la vendita diretta.
 */
const express = require('express');
const router  = express.Router();
const crypto  = require('crypto');
const store   = require('../services/store');
const { getBaseUrl } = require('../utils/baseUrl');

// ── Helpers Upstash Redis diretti (per liste) ─────────────────────────────────

async function redisCmd(...args) {
  const url   = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!resp.ok) return null;
    return (await resp.json()).result;
  } catch { return null; }
}

// ── Auth middleware ────────────────────────────────────────────────────────────

function requireAdmin(req, res, next) {
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken) {
    return res.status(503).json({ error: 'ADMIN_TOKEN non configurato sul server.' });
  }
  const given = String(
    req.headers['x-admin-token'] ||
    req.query.token ||
    req.body?.adminToken ||
    ''
  );
  if (
    given.length !== adminToken.length ||
    !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(adminToken))
  ) {
    return res.status(401).json({ error: 'Non autorizzato.' });
  }
  next();
}

// ── POST /api/admin/demo ──────────────────────────────────────────────────────

router.post('/demo', requireAdmin, (req, res) => {
  try {
    const { restaurantName, city, phone, openingHours, menuText, cuisine, primaryColor } = req.body || {};

    if (!restaurantName || typeof restaurantName !== 'string' || restaurantName.trim().length < 2) {
      return res.status(400).json({ error: 'Nome ristorante obbligatorio (min 2 caratteri).' });
    }

    const slug = restaurantName.trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30);
    const botId = `demo_${slug}`;

    const config = {
      restaurantName: restaurantName.trim(),
      cuisine:        (cuisine || 'italiana').trim(),
      phone:          (phone || '').trim(),
      address:        (city || '').trim(),
      openingHours:   (openingHours || 'Lun-Dom: 12:00–15:00 | 19:00–23:00').trim(),
      menuText:       (menuText || '').trim(),
      welcomeMessage: `Ciao! 👋 Sono GustoBot di ${restaurantName.trim()}! Come posso aiutarti?`,
      primaryColor:   /^#[0-9a-fA-F]{6}$/.test(primaryColor || '') ? primaryColor : '#e74c3c',
      closingDays: '', allergens: '', reservationLink: '',
      instagramUrl: '', facebookUrl: '', customInstructions: '',
      _isDemoBot: true,
      createdAt: new Date().toISOString(),
    };

    store.set('botConfigs', botId, config);

    if (!store.get('accounts', botId)) {
      store.set('accounts', botId, {
        botId, plan: 'basic', status: 'trialing', email: '',
        restaurantName: config.restaurantName,
        _isDemoAccount: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    const baseUrl    = getBaseUrl(req);
    const previewUrl = `${baseUrl}/preview?botId=${encodeURIComponent(botId)}`;

    // Usa il telefono del RISTORANTE (con prefisso 39) come destinatario WhatsApp.
    // Fallback: link generico senza numero (l'utente sceglie a chi inviare).
    const rawPhone = (config.phone || '').replace(/\D/g, '');
    const waNum    = rawPhone
      ? (rawPhone.startsWith('39') ? rawPhone : `39${rawPhone}`)
      : '';
    const waText = encodeURIComponent(
      `Ciao! Ho preparato una demo personalizzata di GustoAI per "${config.restaurantName}".\n\nProva il tuo assistente AI gratuito qui:\n${previewUrl}\n\nSe ti piace possiamo attivarlo sul tuo sito in 5 minuti! 🚀`
    );
    const waUrl = waNum ? `https://wa.me/${waNum}?text=${waText}` : `https://wa.me/?text=${waText}`;

    res.json({ success: true, botId, previewUrl, waUrl, config });
  } catch (err) {
    console.error('Admin demo error:', err.message);
    res.status(500).json({ error: 'Errore interno.' });
  }
});

// ── GET /api/admin/demos ──────────────────────────────────────────────────────

router.get('/demos', requireAdmin, (req, res) => {
  const baseUrl     = getBaseUrl(req);
  const demoAccounts = store.all('accounts').filter(a => a._isDemoAccount);
  const demos = demoAccounts.map(acc => {
    const cfg = store.get('botConfigs', acc.botId) || {};
    return {
      botId:          acc.botId,
      restaurantName: cfg.restaurantName || acc.restaurantName || '',
      createdAt:      acc.createdAt,
      previewUrl:     `${baseUrl}/preview?botId=${encodeURIComponent(acc.botId)}`,
    };
  });
  res.json({ success: true, demos });
});

// ── DELETE /api/admin/demo/:botId ─────────────────────────────────────────────

router.delete('/demo/:botId', requireAdmin, (req, res) => {
  const { botId } = req.params;
  if (!/^demo_[a-z0-9_]{1,40}$/.test(botId)) {
    return res.status(400).json({ error: 'botId non valido.' });
  }
  store.set('botConfigs', botId, null);
  store.set('accounts',   botId, null);
  res.json({ success: true });
});

// ── GET /api/admin/leads ──────────────────────────────────────────────────────
// Legge la lista "prospector:leads" da Upstash Redis (LRANGE 0 -1).
// Ritorna i lead in ordine decrescente (più recenti prima).

router.get('/leads', requireAdmin, async (req, res) => {
  try {
    const raw = await redisCmd('LRANGE', 'prospector:leads', 0, -1);
    if (!raw || !Array.isArray(raw)) {
      return res.json({ success: true, leads: [] });
    }
    const leads = raw
      .map(item => { try { return JSON.parse(item); } catch { return null; } })
      .filter(Boolean)
      .reverse(); // più recenti prima
    res.json({ success: true, leads });
  } catch (err) {
    console.error('Admin leads error:', err.message);
    res.status(500).json({ error: 'Errore nel recupero lead.' });
  }
});

// ── DELETE /api/admin/leads ───────────────────────────────────────────────────
// Svuota l'intera lista prospector:leads (utile per reset).

router.delete('/leads', requireAdmin, async (req, res) => {
  try {
    await redisCmd('DEL', 'prospector:leads');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Errore nella cancellazione.' });
  }
});

module.exports = router;
module.exports.requireAdmin = requireAdmin;
