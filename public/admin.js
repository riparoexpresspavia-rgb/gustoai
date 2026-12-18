// GustoAI — Admin Panel JS
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  function getToken() { return $('adminToken').value.trim(); }

  function showFeedback(elId, msg, type) {
    const el = $(elId);
    if (!el) return;
    el.textContent = msg;
    el.className = 'adm-feedback ' + (type || '');
  }

  function esc(str) {
    return String(str||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function copyText(elId, btn) {
    const text = $(elId) ? $(elId).textContent.trim() : '';
    if (!text) return;
    const orig = btn.textContent;
    const done = () => { btn.textContent='✅ Copiato!'; setTimeout(()=>{btn.textContent=orig;},2200); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(()=>fallbackCopy(text,done));
    } else { fallbackCopy(text,done); }
  }
  window.copyText = copyText;

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText='position:fixed;top:-9999px;left:-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); cb(); } catch {}
    document.body.removeChild(ta);
  }

  // ── Genera demo ───────────────────────────────────────────────────────────
  const demoForm = $('demoForm');
  if (demoForm) {
    demoForm.addEventListener('submit', async function(e) {
      e.preventDefault();
      const token = getToken();
      if (!token) { showFeedback('demoFeedback','⚠️ Inserisci l\'ADMIN_TOKEN.','error'); return; }
      const btn = $('demoSubmitBtn');
      btn.disabled = true; btn.textContent = 'Generazione...';
      $('demoResult').style.display = 'none';
      showFeedback('demoFeedback','','');
      const payload = {
        adminToken: token,
        restaurantName: $('f_name').value.trim(),
        city:        $('f_city').value.trim(),
        phone:       $('f_phone').value.trim(),
        cuisine:     $('f_cuisine').value.trim(),
        openingHours:$('f_hours').value.trim(),
        menuText:    $('f_menu').value.trim(),
        primaryColor:$('f_color').value,
      };
      if (!payload.restaurantName) {
        showFeedback('demoFeedback','⚠️ Nome ristorante obbligatorio.','error');
        btn.disabled=false; btn.textContent='🚀 Genera link demo personalizzata'; return;
      }
      try {
        const resp = await fetch('/api/admin/demo', {
          method:'POST',
          headers:{'Content-Type':'application/json','x-admin-token':token},
          body: JSON.stringify(payload),
        });
        const data = await resp.json().catch(()=>({}));
        if (!resp.ok) {
          showFeedback('demoFeedback','❌ '+(data.error||'Errore imprevisto.'),'error');
        } else {
          showFeedback('demoFeedback','✅ Demo creata! botId: '+data.botId,'success');
          $('resPreviewUrl').textContent = data.previewUrl;
          $('resPreviewOpen').href       = data.previewUrl;
          $('resWaUrl').textContent      = data.waUrl;
          $('resWaOpen').href            = data.waUrl;
          $('demoResult').style.display  = 'block';
          loadDemos();
        }
      } catch(err) {
        showFeedback('demoFeedback','❌ Errore: '+err.message,'error');
      }
      btn.disabled=false; btn.textContent='🚀 Genera link demo personalizzata';
    });
  }

  // ── Lista demo ────────────────────────────────────────────────────────────
  async function loadDemos() {
    const token = getToken(); if (!token) return;
    const list = $('demosList');
    list.innerHTML = '<div class="adm-empty">Caricamento...</div>';
    try {
      const resp = await fetch('/api/admin/demos', { headers:{'x-admin-token':token} });
      const data = await resp.json().catch(()=>({}));
      if (!resp.ok) { list.innerHTML=`<div class="adm-empty">Errore: ${esc(data.error||resp.status)}</div>`; return; }
      if (!data.demos||data.demos.length===0) { list.innerHTML='<div class="adm-empty">Nessuna demo creata.</div>'; return; }
      list.innerHTML = data.demos.map(d=>`
        <div class="adm-demo-item">
          <div class="adm-demo-name">🍽️ ${esc(d.restaurantName)}</div>
          <div class="adm-demo-meta">${esc(d.botId)} &mdash; ${new Date(d.createdAt).toLocaleDateString('it-IT')}</div>
          <div class="adm-demo-actions">
            <a href="${esc(d.previewUrl)}" target="_blank" class="adm-btn adm-btn-outline adm-btn-sm">👁️ Apri</a>
            <button class="adm-btn adm-btn-outline adm-btn-sm" onclick="copyUrlDirect('${esc(d.previewUrl)}',this)">📋 Copia</button>
            <button class="adm-btn adm-btn-outline adm-btn-sm adm-btn-danger" onclick="deleteDemo('${esc(d.botId)}',this)">🗑️ Elimina</button>
          </div>
        </div>`).join('');
    } catch { list.innerHTML='<div class="adm-empty">Errore di connessione.</div>'; }
  }
  window.loadDemos = loadDemos;

  window.copyUrlDirect = function(url, btn) {
    const orig = btn.textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(()=>{
      btn.textContent='✅ Copiato!'; setTimeout(()=>{btn.textContent=orig;},2200);
    });
  };

  window.deleteDemo = async function(botId, btn) {
    if (!confirm('Eliminare la demo "'+botId+'"?')) return;
    btn.disabled=true;
    try {
      const r = await fetch('/api/admin/demo/'+encodeURIComponent(botId),{method:'DELETE',headers:{'x-admin-token':getToken()}});
      if (r.ok) loadDemos(); else btn.disabled=false;
    } catch { btn.disabled=false; }
  };

  // ── Lead Prospector ───────────────────────────────────────────────────────

  /**
   * Determina se un numero di telefono è un cellulare italiano.
   * Regola: dopo aver rimosso prefisso internazionale (+39/0039),
   * il numero inizia con 3 (es. 320..., 347..., 391...).
   */
  function isMobilePhone(phone) {
    if (!phone) return false;
    const digits = phone.replace(/[\s\-().+]/g, '');
    // Rimuovi prefisso 0039 o 39 se seguito da 3
    const stripped = digits.replace(/^(?:0039|39)(?=3)/, '');
    return /^3\d{8,9}$/.test(stripped);
  }

  /**
   * Dato un lead, restituisce il numero WA da usare:
   * - prima cerca lead.whatsappNumber (trovato scraping)
   * - poi usa lead.phone se è mobile
   * - altrimenti null
   */
  function resolveWaNumber(lead) {
    if (lead.whatsappNumber) {
      const n = lead.whatsappNumber.replace(/\D/g, '');
      return n || null;
    }
    if (isMobilePhone(lead.phone)) {
      const raw = (lead.phone || '').replace(/\D/g, '');
      return raw.startsWith('39') ? raw : '39' + raw;
    }
    return null;
  }

  /**
   * Costruisce il link WhatsApp verso il numero del ristorante.
   */
  function buildLeadWaUrl(lead) {
    const waNum    = resolveWaNumber(lead);
    const previewUrl = lead.previewUrl || '';
    let msg;
    if (lead.usesTheFork) {
      msg = `Ciao! Ho visto che ${lead.name} usa TheFork. Con GustoAI puoi ottenere le stesse prenotazioni sul tuo sito, azzerando le commissioni TheFork.\n\nHo già preparato una demo gratuita personalizzata per voi:\n${previewUrl}\n\nPossiamo attivarlo in 5 minuti — senza impegno! 🚀`;
    } else {
      msg = `Ciao! Ho preparato una demo personalizzata di GustoAI per "${lead.name}".\n\nProva il tuo assistente AI gratuito qui:\n${previewUrl}\n\nSe ti piace possiamo attivarlo sul tuo sito in 5 minuti! 🚀`;
    }
    const waText = encodeURIComponent(msg);
    return waNum ? `https://wa.me/${waNum}?text=${waText}` : `https://wa.me/?text=${waText}`;
  }

  /**
   * Costruisce il link mailto: con oggetto e testo precompilati.
   */
  function buildEmailUrl(lead) {
    const previewUrl = lead.previewUrl || '';
    const subject = lead.usesTheFork
      ? `GustoAI: elimina le commissioni TheFork — demo gratuita per ${lead.name}`
      : `GustoAI: il tuo assistente AI gratuito — demo per ${lead.name}`;
    const body = lead.usesTheFork
      ? `Buongiorno,\n\nho notato che ${lead.name} utilizza TheFork per gestire le prenotazioni.\n\nCon GustoAI puoi ottenere le stesse prenotazioni direttamente dal tuo sito, azzerando le commissioni.\n\nHo preparato una demo gratuita personalizzata per voi:\n${previewUrl}\n\nPossiamo attivarlo in 5 minuti, senza impegno.\n\nA presto!`
      : `Buongiorno,\n\nho preparato una demo gratuita di GustoAI, il chatbot AI per ristoranti, personalizzata per ${lead.name}.\n\nPuoi provarla qui:\n${previewUrl}\n\nSe ti piace, possiamo attivarlo sul vostro sito in 5 minuti.\n\nA presto!`;
    return `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  async function loadProspectorLeads() {
    const token = getToken(); if (!token) return;
    const container = $('leadsList');
    container.innerHTML = '<div class="adm-empty">Caricamento...</div>';
    try {
      const resp = await fetch('/api/admin/leads', { headers: { 'x-admin-token': token } });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        container.innerHTML = `<div class="adm-empty">Errore: ${esc(data.error || resp.status)}</div>`;
        return;
      }
      if (!data.leads || data.leads.length === 0) {
        container.innerHTML = '<div class="adm-empty">Nessun lead trovato. Esegui <code>node scripts/agent-prospector.js "Pavia"</code> sul PC.</div>';
        return;
      }
      const rows = data.leads.map(l => {
        const theforkBadge = l.usesTheFork
          ? '<span class="adm-badge-fork">🎯 TheFork</span>'
          : '';
        const emailInfo = l.email
          ? `<a href="mailto:${esc(l.email)}" class="adm-lead-link">${esc(l.email)}</a>`
          : '<span class="adm-lead-nd">—</span>';
        const phoneInfo = l.phone || '—';
        const hasWa     = Boolean(resolveWaNumber(l));
        const date      = l.createdAt ? new Date(l.createdAt).toLocaleDateString('it-IT') : '';

        // Indicatori WA / cellulare
        const waBadge = l.whatsappNumber
          ? '<span class="adm-badge-wa" title="Numero WhatsApp trovato sul sito">💬 WA</span> '
          : (isMobilePhone(l.phone) ? '<span class="adm-badge-mobile" title="Cellulare">📱</span> ' : '');

        // Pulsante di contatto: WA se possibile, Email se fisso + email, disabilitato altrimenti
        let contactBtn;
        if (hasWa) {
          const waUrl = buildLeadWaUrl(l);
          contactBtn = `<a href="${esc(waUrl)}" target="_blank" class="adm-btn adm-btn-green adm-btn-sm">📲 WhatsApp</a>`;
        } else if (l.email) {
          const mailUrl = buildEmailUrl(l);
          contactBtn = `<a href="${esc(mailUrl)}" class="adm-btn adm-btn-blue adm-btn-sm">✉️ Invia Email</a>`;
        } else {
          contactBtn = `<button class="adm-btn adm-btn-outline adm-btn-sm" disabled title="Fisso senza email: contatto non disponibile">📵 Solo fisso</button>`;
        }

        return `
          <tr class="adm-lead-row${l.usesTheFork ? ' adm-lead-row--fork' : ''}">
            <td class="adm-lead-name">
              ${theforkBadge}
              <strong>${esc(l.name)}</strong>
              <div class="adm-lead-city">${esc(l.city || '')}</div>
            </td>
            <td class="adm-lead-contact">
              <div>${waBadge}${esc(phoneInfo)}</div>
              <div>${emailInfo}</div>
            </td>
            <td class="adm-lead-date">${date}</td>
            <td class="adm-lead-actions">
              <a href="${esc(l.previewUrl)}" target="_blank" class="adm-btn adm-btn-outline adm-btn-sm">👁️ Preview</a>
              ${contactBtn}
            </td>
          </tr>`;
      }).join('');
      const theforkCount = data.leads.filter(l => l.usesTheFork).length;
      const summary = theforkCount > 0
        ? `<div class="adm-leads-summary">🎯 <strong>${theforkCount}</strong> target TheFork su <strong>${data.leads.length}</strong> lead totali</div>`
        : `<div class="adm-leads-summary"><strong>${data.leads.length}</strong> lead trovati</div>`;
      container.innerHTML = summary + `
        <div class="adm-table-wrap">
          <table class="adm-leads-table">
            <thead><tr>
              <th>Ristorante</th>
              <th>Contatti</th>
              <th>Data</th>
              <th>Azioni</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    } catch (err) {
      container.innerHTML = `<div class="adm-empty">Errore di connessione: ${esc(err.message)}</div>`;
    }
  }
  window.loadProspectorLeads = loadProspectorLeads;

  window.clearProspectorLeads = async function() {
    if (!confirm('Svuotare tutta la lista dei lead del prospector?')) return;
    const token = getToken(); if (!token) return;
    try {
      const r = await fetch('/api/admin/leads', { method: 'DELETE', headers: { 'x-admin-token': token } });
      if (r.ok) {
        $('leadsList').innerHTML = '<div class="adm-empty">Lista svuotata.</div>';
      }
    } catch {}
  };

})();
