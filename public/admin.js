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

})();
