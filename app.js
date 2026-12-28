(() => {
  const DATA = window.VIALATTEA_DATA;
  const { imgW, imgH, crop, sectors, lifts, georef } = DATA;

  // =========================================================================
  // 1. THIN-PLATE SPLINE (TPS) GPS -> MAP PROJECTION
  // =========================================================================
  function tpsBasis(r2) {
    return r2 < 1e-12 ? 0 : r2 * Math.log(r2) * 0.5;
  }

  function gpsToMap(lat, lon) {
    const x = (lon - georef.lon0) * 111.32 * georef.cos0;
    const y = (lat - georef.lat0) * 110.574;
    const n = georef.coords.length;
    let pdfX = georef.wx[n] + georef.wx[n + 1] * x + georef.wx[n + 2] * y;
    let pdfY = georef.wy[n] + georef.wy[n + 1] * x + georef.wy[n + 2] * y;
    for (let i = 0; i < n; i++) {
      const dx = x - georef.coords[i][0];
      const dy = y - georef.coords[i][1];
      const u = tpsBasis(dx * dx + dy * dy);
      pdfX += georef.wx[i] * u;
      pdfY += georef.wy[i] * u;
    }
    const mapX = (pdfX - crop.x) * crop.scale;
    const mapY = (pdfY - crop.y) * crop.scale;
    const inside = mapX >= -80 && mapX <= imgW + 80 && mapY >= -80 && mapY <= imgH + 80;
    return { x: mapX, y: mapY, inside };
  }

  function findNearestLift(mapX, mapY) {
    let best = null;
    let bestD = Infinity;
    for (const l of lifts) {
      const d = Math.hypot(l.x - mapX, l.y - mapY);
      if (d < bestD) { bestD = d; best = l; }
    }
    return best;
  }

  // =========================================================================
  // 2. LEAFLET MAP SETUP (L.CRS.Simple, 100% offline)
  // =========================================================================
  const bounds = [[0, 0], [imgH, imgW]];
  const map = L.map('map', {
    crs: L.CRS.Simple,
    minZoom: -2.2,
    maxZoom: 2.5,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 85,
    maxBounds: [[-350, -350], [imgH + 350, imgW + 350]],
    maxBoundsViscosity: 0.85,
    zoomControl: false,
    attributionControl: true,
  });

  map.attributionControl.setPrefix('Vialattea 2D v18 (60fps) • Hors-ligne');
  L.imageOverlay('./assets/vialattea-map-2026.jpg', bounds).addTo(map);
  map.fitBounds(bounds);

  // =========================================================================
  // 3. SINGLE HIDPI 60 FPS CANVAS LAYER FOR ALL 74 LIFT BADGES (ZERO DOM LAG)
  // =========================================================================
  let showLabels = true;
  let hitLiftBoxes = [];

  const LiftCanvasLayer = L.Layer.extend({
    onAdd(m) {
      this._map = m;
      const c = L.DomUtil.create('canvas', 'leaflet-zoom-animated ski-vector-canvas');
      c.style.pointerEvents = 'none';
      this._canvas = c;
      this._ctx = c.getContext('2d');
      m.getPanes().overlayPane.appendChild(c);

      m.on('moveend zoomend resize viewreset', this._reset, this);
      m.on('zoom', this._onZoom, this);
      if (m.options.zoomAnimation && L.Browser.any3d) {
        m.on('zoomanim', this._animateZoom, this);
      }
      this._reset();
    },

    onRemove(m) {
      L.DomUtil.remove(this._canvas);
      m.off('moveend zoomend resize viewreset', this._reset, this);
      m.off('zoom', this._onZoom, this);
      m.off('zoomanim', this._animateZoom, this);
    },

    _updateTransform(center, zoom) {
      if (!this._nw) return;
      const m = this._map;
      const scale = m.getZoomScale(zoom, this._zoom);
      const offset = m._latLngToNewLayerPoint(this._nw, zoom, center);
      L.DomUtil.setTransform(this._canvas, offset, scale);
    },

    _onZoom() {
      this._updateTransform(this._map.getCenter(), this._map.getZoom());
    },

    _animateZoom(e) {
      this._updateTransform(e.center, e.zoom);
    },

    _reset() {
      const m = this._map;
      const size = m.getSize();
      const pad = Math.round(Math.max(size.x, size.y) * 0.15);
      const topLeft = m.containerPointToLayerPoint([-pad, -pad]);
      const w = size.x + pad * 2;
      const h = size.y + pad * 2;
      this._nw = m.layerPointToLatLng(topLeft);
      this._zoom = m.getZoom();
      this._topLeft = topLeft;
      this._w = w;
      this._h = h;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const c = this._canvas;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      L.DomUtil.setTransform(c, topLeft, 1);

      this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._draw();
    },

    _draw() {
      const m = this._map;
      const ctx = this._ctx;
      const ox = this._topLeft.x;
      const oy = this._topLeft.y;
      const W = this._w;
      const H = this._h;
      const z = m.getZoom();

      ctx.clearRect(0, 0, W, H);
      hitLiftBoxes = [];

      const p0 = m.latLngToLayerPoint([0, 0]);
      const p1 = m.latLngToLayerPoint([1000, 1000]);
      const scaleX = (p1.x - p0.x) / 1000;
      const scaleY = (p1.y - p0.y) / 1000;
      const baseX = p0.x - ox;
      const baseY = p0.y - oy;
      const toX = (mx) => baseX + mx * scaleX;
      const toY = (my) => baseY + my * scaleY;

      const zScale = Math.max(0.76, Math.min(1.32, 0.94 + z * 0.16));
      const lFont = Math.round(9.4 * zScale * 10) / 10;
      const showNames = showLabels && z >= -1.0;

      function fillRoundRect(x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      }

      for (const lift of lifts) {
        const sx = toX(lift.x), sy = toY(lift.y);
        if (sx < -80 || sx > W + 80 || sy < -30 || sy > H + 30) continue;

        const color = sectors[lift.sector].color;
        const numStr = String(lift.id);
        ctx.font = `800 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
        const numW = Math.max(18, ctx.measureText(numStr).width + 8);
        const h = lFont + 7;

        let totalW = numW;
        if (showNames) {
          ctx.font = `700 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
          totalW += ctx.measureText(lift.name).width + 9;
        }

        const bx = sx - totalW / 2;
        const by = sy - h / 2;
        hitLiftBoxes.push({ lift, x1: bx + ox, y1: by + oy, x2: bx + totalW + ox, y2: by + h + oy });

        fillRoundRect(bx, by, totalW, h, showNames ? 4 : h / 2);
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        fillRoundRect(bx, by, numW, h, showNames ? 3 : h / 2);
        ctx.fillStyle = color;
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(numStr, bx + numW / 2, sy + 0.5);

        if (showNames) {
          ctx.textAlign = 'left';
          ctx.font = `700 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.fillStyle = '#0f1c2e';
          ctx.fillText(lift.name, bx + numW + 4.5, sy + 0.5);
        }
      }
    },
  });

  const liftCanvasLayer = new LiftCanvasLayer().addTo(map);
  const liftById = new Map(lifts.map((l) => [String(l.id), l]));

  // Instant Canvas tap hit-testing
  map.on('click', (e) => {
    searchResults.classList.add('hidden');
    const lp = e.layerPoint;
    for (let i = hitLiftBoxes.length - 1; i >= 0; i--) {
      const b = hitLiftBoxes[i];
      if (lp.x >= b.x1 - 5 && lp.x <= b.x2 + 5 && lp.y >= b.y1 - 5 && lp.y <= b.y2 + 5) {
        openLiftSheet(b.lift);
        return;
      }
    }
  });

  const btnLabels = document.getElementById('btn-labels');
  btnLabels.addEventListener('click', () => {
    showLabels = !showLabels;
    btnLabels.classList.toggle('active', showLabels);
    liftCanvasLayer._draw();
  });

  // =========================================================================
  // 4. LIFT DETAIL BOTTOM SHEET & LIVE OPENING STATUS
  // =========================================================================
  const liftSheet = document.getElementById('lift-sheet');
  document.getElementById('sheet-close').addEventListener('click', () => {
    liftSheet.classList.add('hidden');
  });

  function computeLiftStatus(hoursStr) {
    if (!hoursStr || hoursStr === 'SN') {
      return { text: 'Selon enneigement (SN)', cls: 'status-soon' };
    }
    const m = hoursStr.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    if (!m) return { text: hoursStr, cls: '' };
    const now = new Date();
    const curMin = now.getHours() * 60 + now.getMinutes();
    const openMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    const closeMin = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);

    if (curMin < openMin) return { text: `Ouvre à ${m[1]}:${m[2]}`, cls: 'status-closed' };
    if (curMin >= closeMin) return { text: `Fermé (${m[3]}:${m[4]})`, cls: 'status-closed' };
    const rem = closeMin - curMin;
    if (rem <= 45) return { text: `Ferme dans ${rem} min !`, cls: 'status-soon' };
    return { text: `Ouvert (jusqu'à ${m[3]}:${m[4]})`, cls: 'status-open' };
  }

  function openLiftSheet(lift) {
    const sector = sectors[lift.sector];
    const numEl = document.getElementById('sheet-num');
    numEl.textContent = lift.id;
    numEl.style.background = sector.color;
    document.getElementById('sheet-name').textContent = lift.name;
    document.getElementById('sheet-sector').textContent = sector.title;
    document.getElementById('sheet-type').textContent = `${lift.typeFr} (${lift.type})`;
    document.getElementById('sheet-hours').textContent = lift.hours;
    document.getElementById('sheet-ped').textContent = lift.ped ? 'Oui — Piétons autorisés (P)' : 'Skieurs uniquement';

    const st = computeLiftStatus(lift.hours);
    const stEl = document.getElementById('sheet-status');
    stEl.textContent = st.text;
    stEl.className = st.cls;

    liftSheet.classList.remove('hidden');
  }

  // =========================================================================
  // 5. SECTOR QUICK-JUMP CHIPS & SEARCH
  // =========================================================================
  const sectorChips = document.getElementById('sector-chips');
  for (const s of Object.values(sectors)) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.dataset.sector = s.id;
    btn.textContent = s.shortTitle;
    btn.style.borderLeft = `4px solid ${s.color}`;
    sectorChips.appendChild(btn);
  }

  sectorChips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip[data-sector]');
    if (!btn) return;
    sectorChips.querySelectorAll('.chip[data-sector]').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    const secId = btn.dataset.sector;
    if (secId === 'all') {
      map.flyToBounds(bounds, { duration: 0.55 });
    } else if (sectors[secId]) {
      map.flyToBounds(sectors[secId].bounds, { duration: 0.55, padding: [20, 20] });
    }
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    sectorChips.querySelectorAll('.chip[data-sector]').forEach((c) => c.classList.toggle('active', c.dataset.sector === 'all'));
    map.flyToBounds(bounds, { duration: 0.55 });
  });

  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');
  const searchClear = document.getElementById('search-clear');

  function norm(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function renderSearch(q) {
    const clean = norm(q).trim();
    searchClear.classList.toggle('hidden', !clean);
    if (!clean) { searchResults.classList.add('hidden'); return; }
    const hits = lifts.filter(
      (l) => norm(l.name).includes(clean) || norm(String(l.id)) === clean || norm(sectors[l.sector].title).includes(clean)
    ).slice(0, 12);

    if (hits.length === 0) {
      searchResults.innerHTML = `<div class="search-item"><div class="search-sub">Aucune remontée trouvée pour « ${q} »</div></div>`;
    } else {
      searchResults.innerHTML = hits
        .map((l) => {
          const s = sectors[l.sector];
          return `
            <div class="search-item" data-id="${l.id}">
              <span class="search-num" style="background:${s.color}">${l.id}</span>
              <div class="search-main">
                <div class="search-name">${l.name}</div>
                <div class="search-sub">${s.shortTitle} • ${l.typeFr} • ${l.hours}</div>
              </div>
            </div>`;
        })
        .join('');
    }
    searchResults.classList.remove('hidden');
  }

  searchInput.addEventListener('input', (e) => renderSearch(e.target.value));
  searchClear.addEventListener('click', () => { searchInput.value = ''; renderSearch(''); searchInput.focus(); });
  searchResults.addEventListener('click', (e) => {
    const item = e.target.closest('.search-item');
    if (!item || !item.dataset.id) return;
    const lift = liftById.get(item.dataset.id);
    if (!lift) return;
    searchResults.classList.add('hidden');
    searchInput.blur();
    map.flyTo([lift.y, lift.x], 0.75, { duration: 0.6 });
    openLiftSheet(lift);
  });

  // =========================================================================
  // 6. REAL-TIME GPS TRACKING
  // =========================================================================
  const btnGps = document.getElementById('btn-gps');
  const btnShare = document.getElementById('btn-share');
  const gpsBanner = document.getElementById('gps-banner');
  const gpsBannerText = document.getElementById('gps-banner-text');

  let watchId = null;
  let gpsMarker = null;
  let gpsAccuracyCircle = null;
  let followGps = false;
  let lastGps = null;

  const gpsIcon = L.divIcon({
    className: 'gps-beacon-wrap',
    html: '<div class="gps-beacon"><div class="gps-pulse"></div><div class="gps-core"></div></div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

  function showGpsBanner(text, mode = '') {
    gpsBanner.className = `gps-banner ${mode}`;
    gpsBannerText.textContent = text;
    gpsBanner.classList.remove('hidden');
  }

  function updateGpsPosition(lat, lon, accuracyMeters = 15, altitude = null) {
    const proj = gpsToMap(lat, lon);
    if (!proj.inside) {
      showGpsBanner(`Hors du domaine Vialattea (${lat.toFixed(4)}, ${lon.toFixed(4)})`, 'error');
      return;
    }

    if (!gpsMarker) {
      gpsMarker = L.marker([proj.y, proj.x], { icon: gpsIcon, zIndexOffset: 2000 }).addTo(map);
    } else {
      gpsMarker.setLatLng([proj.y, proj.x]);
    }

    const radiusPx = Math.max(18, Math.min(140, accuracyMeters * 0.35));
    if (!gpsAccuracyCircle) {
      gpsAccuracyCircle = L.circle([proj.y, proj.x], {
        radius: radiusPx, color: '#0284c7', weight: 1.5, fillColor: '#38bdf8', fillOpacity: 0.16,
      }).addTo(map);
    } else {
      gpsAccuracyCircle.setLatLng([proj.y, proj.x]);
      gpsAccuracyCircle.setRadius(radiusPx);
    }

    const nearest = findNearestLift(proj.x, proj.y);
    const altStr = altitude != null ? ` • ${Math.round(altitude)} m` : '';
    const place = nearest ? `Près de [${nearest.id}] ${nearest.name}` : 'Vialattea';
    lastGps = { lat, lon, altStr, place };
    btnShare.classList.remove('hidden');
    showGpsBanner(`GPS ±${Math.round(accuracyMeters)} m${altStr} • ${place}`);

    if (followGps) {
      map.flyTo([proj.y, proj.x], Math.max(map.getZoom(), 0.5), { duration: 0.6 });
      followGps = false;
    }
  }

  btnShare.addEventListener('click', async () => {
    if (!lastGps) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const url = `${location.origin}${location.pathname}?pin=${lastGps.lat.toFixed(5)},${lastGps.lon.toFixed(5)}&t=${hh}:${mm}`;
    const text = `Ma position sur la Vialattea (${lastGps.place}${lastGps.altStr}, ${hh}:${mm})`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Position Vialattea', text, url }); return; } catch (_) {}
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Lien de position copié ✓');
    } catch (_) {
      prompt('Copie ce lien :', url);
    }
  });

  // Display shared friend pin if opened with ?pin=lat,lon&t=HH:MM
  (() => {
    const params = new URLSearchParams(location.search);
    const pin = params.get('pin');
    if (!pin) return;
    const parts = pin.split(',').map(Number);
    if (parts.length !== 2 || parts.some(Number.isNaN)) return;
    const [lat, lon] = parts;
    const timeStr = params.get('t') || '';
    const nameStr = params.get('name') || 'Position partagée';
    const proj = gpsToMap(lat, lon);
    if (!proj.inside) return;

    const label = timeStr ? `📍 ${nameStr} (${timeStr})` : `📍 ${nameStr}`;
    const pinIcon = L.divIcon({
      className: 'shared-pin-wrap',
      html: `<div class="shared-pin"><span class="shared-pin-badge">${label}</span><span class="shared-pin-dot"></span></div>`,
      iconSize: [0, 0],
    });
    L.marker([proj.y, proj.x], { icon: pinIcon, zIndexOffset: 1900 }).addTo(map);
    const nearest = findNearestLift(proj.x, proj.y);
    const where = nearest ? ` • Près de [${nearest.id}] ${nearest.name}` : '';
    showGpsBanner(`${label}${where}`, 'demo');
    setTimeout(() => map.flyTo([proj.y, proj.x], 0.75, { duration: 0.7 }), 200);
  })();

  btnGps.addEventListener('click', () => {
    if (!('geolocation' in navigator)) {
      showGpsBanner('GPS non disponible sur ce navigateur', 'error');
      return;
    }
    followGps = true;
    btnGps.classList.add('tracking');
    showGpsBanner('Acquisition du signal GPS…');

    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = navigator.geolocation.watchPosition(
      (pos) => updateGpsPosition(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, pos.coords.altitude),
      (err) => {
        const msg =
          err.code === 1 ? 'Autorisation GPS refusée (active la localisation)'
          : err.code === 2 ? 'Signal GPS indisponible'
          : 'Délai GPS dépassé';
        showGpsBanner(msg, 'error');
        btnGps.classList.remove('tracking');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  });

  // =========================================================================
  // 7. SERVICE WORKER REGISTRATION (100% OFFLINE + AUTO-UPDATE)
  // =========================================================================
  const toast = document.getElementById('toast');
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 2800);
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update();
      showToast('Carte Vialattea 2D (60fps) prête hors-ligne ✓');
    }).catch(() => {});
  }
})();
