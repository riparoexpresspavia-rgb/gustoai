/**
 * GustoAI — Preview Page Personalizer
 * Carica la config del bot (/api/chat/config/:botId) e aggiorna
 * dinamicamente tutti i contenuti della pagina di anteprima.
 */
(function () {
  'use strict';

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getBotId() {
    var params = new URLSearchParams(window.location.search);
    var id = params.get('botId') || '';
    return /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : null;
  }

  /**
   * Parsea menuText in un array di voci {name, desc, price, emoji}.
   * Supporta formati: "Piatto - desc €14", "Piatto: desc €14", "Piatto €14", righe libere.
   * Restituisce max 8 voci.
   */
  function parseMenuItems(menuText) {
    if (!menuText || !menuText.trim()) return [];
    var EMOJIS = ['🍝','🍖','🐟','🍕','🥗','🍗','🥩','🍲','🫕','🍰','🥐','🍷'];
    var lines = menuText.split(/[\n;|]+/).map(function(l){return l.trim();}).filter(Boolean);
    var items = [], seen = {};
    for (var i = 0; i < lines.length && items.length < 8; i++) {
      var line = lines[i];
      if (line.length < 3) continue;
      if (/^[A-ZÀÈÉÌÍÒÓÙÚ\s]{2,25}$/.test(line) && line.length < 20) continue;
      if (/https?:|<|@|cookie|javascript/i.test(line)) continue;
      var priceMatch = line.match(/(?:€|EUR\s*)(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*€/i);
      var price = priceMatch ? '€ ' + (priceMatch[1] || priceMatch[2]).replace(',','.') : '';
      var clean = line.replace(/(?:€|EUR\s*)[\d.,]+|[\d.,]+\s*€/gi,'').replace(/\s{2,}/g,' ').trim();
      clean = clean.replace(/^[-–—:·•*]+\s*/,'').replace(/\s*[-–—:·•*]+$/,'').trim();
      if (!clean || clean.length < 3) continue;
      var sepMatch = clean.match(/^(.{3,40}?)(?:\s*[-–—:]\s*)(.+)$/);
      var name, desc;
      if (sepMatch && sepMatch[2] && sepMatch[2].trim().length > 2) {
        name = sepMatch[1].trim(); desc = sepMatch[2].trim();
      } else {
        name = clean.length > 45 ? clean.slice(0,42)+'…' : clean; desc = '';
      }
      var key = name.toLowerCase().slice(0,20);
      if (seen[key]) continue;
      seen[key] = true;
      items.push({ name:name, desc:desc, price:price, emoji:EMOJIS[items.length % EMOJIS.length] });
    }
    return items;
  }

  function renderDishes(items) {
    var section = document.getElementById('dishesSection');
    var grid    = document.getElementById('dishesGrid');
    if (!section || !grid) return;
    if (!items || items.length === 0) { section.style.display = 'none'; return; }
    grid.innerHTML = items.map(function(item) {
      return '<div class="dish-card">' +
        '<span class="dish-emoji">' + item.emoji + '</span>' +
        '<div class="dish-info">' +
          '<div class="dish-name">' + esc(item.name) + '</div>' +
          (item.desc ? '<div class="dish-desc">' + esc(item.desc) + '</div>' : '') +
          (item.price ? '<div class="dish-price">' + esc(item.price) + '</div>' : '') +
        '</div></div>';
    }).join('');
    section.style.display = '';
  }

  function applyConfig(cfg) {
    var name = cfg.restaurantName || 'Il Ristorante';

    document.title = name + ' — Anteprima GustoAI';

    var logoEl = document.getElementById('heroLogo');
    if (logoEl) logoEl.textContent = '🍽️ ' + name;

    var eyebrowEl = document.getElementById('heroEyebrow');
    if (eyebrowEl && cfg.cuisine) eyebrowEl.textContent = 'Cucina ' + cfg.cuisine;

    var subtitleEl = document.getElementById('heroSubtitle');
    if (subtitleEl && cfg.address) subtitleEl.textContent = cfg.address;

    if (cfg.primaryColor && /^#[0-9a-fA-F]{6}$/.test(cfg.primaryColor)) {
      var cta = document.getElementById('heroCta');
      if (cta) cta.style.background = cfg.primaryColor;
    }

    var orariEl = document.getElementById('infoOrari');
    if (orariEl && cfg.openingHours) {
      orariEl.innerHTML = esc(cfg.openingHours).replace(/\s*[|,]\s*/g, '<br>');
    }

    var addrEl = document.getElementById('infoAddress');
    if (addrEl && cfg.address) {
      addrEl.innerHTML = esc(cfg.address).replace(/,\s*/g, '<br>');
    }

    var phoneEl = document.getElementById('infoPhone');
    if (phoneEl && cfg.phone) {
      phoneEl.innerHTML = '<a href="tel:' + esc(cfg.phone.replace(/\s/g,'')) +
        '" style="color:inherit;text-decoration:none;">' + esc(cfg.phone) + '</a>';
    }

    var footerNameEl = document.getElementById('footerName');
    if (footerNameEl) footerNameEl.textContent = name;

    var footerAddrEl = document.getElementById('footerAddress');
    if (footerAddrEl && cfg.address) footerAddrEl.textContent = ' · ' + cfg.address;

    var chefDescEl = document.getElementById('chefDesc');
    if (chefDescEl) {
      chefDescEl.textContent = 'Ogni giorno il nostro chef seleziona ingredienti freschi per ' +
        'portarti i sapori più autentici di ' + name + '.';
    }

    renderDishes(parseMenuItems(cfg.menuText));
  }

  async function init() {
    var botId = getBotId();
    if (!botId) return;
    try {
      var resp = await fetch('/api/chat/config/' + encodeURIComponent(botId));
      if (!resp.ok) return;
      var cfg = await resp.json();
      applyConfig(cfg);
    } catch (e) {
      console.warn('[GustoAI Preview] Config non caricata:', e.message);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
