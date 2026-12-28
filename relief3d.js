(() => {
  const D = window.VIALATTEA_3D;
  const { proj, dem, pistes, lifts, peaks, villages, sectors } = D;

  const DIFF_COLOR = { n: '#16a34a', e: '#1d4ed8', i: '#dc2626', a: '#111827' };
  const DIFF_LABEL = { n: 'Verte (Très facile)', e: 'Bleue (Facile)', i: 'Rouge (Moyenne)', a: 'Noire (Difficile)' };

  // =========================================================================
  // 1. EXACT OFFLINE 3D PROJECTION (GPS lat/lon -> map x/y via offline DEM)
  // =========================================================================
  function getOfflineElev(lat, lon) {
    const u = (proj.lonLeft - lon) / (proj.lonLeft - proj.lonRight);
    const v = (lat - proj.latBack) / (proj.latFront - proj.latBack);
    const fx = Math.max(0, Math.min(dem.w - 1.001, u * (dem.w - 1)));
    const fy = Math.max(0, Math.min(dem.h - 1.001, v * (dem.h - 1)));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const e00 = dem.v[y0 * dem.w + x0];
    const e10 = dem.v[y0 * dem.w + x0 + 1];
    const e01 = dem.v[(y0 + 1) * dem.w + x0];
    const e11 = dem.v[(y0 + 1) * dem.w + x0 + 1];
    return (e00 * (1 - tx) + e10 * tx) * (1 - ty) + (e01 * (1 - tx) + e11 * tx) * ty;
  }

  function gpsTo3DMap(lat, lon, gpsAlt = null) {
    const z = getOfflineElev(lat, lon);
    const u = (proj.lonLeft - lon) / (proj.lonLeft - proj.lonRight);
    const v = (lat - proj.latBack) / (proj.latFront - proj.latBack);
    const persp = 0.96 + 0.06 * v;
    const sx = proj.W / 2 + (u - 0.5) * (proj.W - proj.padX * 2) * persp;
    const baseY = proj.baseTop + v * (proj.baseBot - proj.baseTop);
    const sy = baseY - (z - proj.zBase) * proj.zScale;
    const ly = proj.H - sy;
    const inside = sx >= -60 && sx <= proj.W + 60 && ly >= -60 && ly <= proj.H + 60;
    return { x: sx, y: ly, elev: gpsAlt != null ? Math.round(gpsAlt) : Math.round(z), inside };
  }

  function pointToSegDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function findNearestPiste(mx, my) {
    let best = null, bestD = Infinity;
    for (const p of pistes) {
      if (!p.n) continue;
      for (let i = 1; i < p.p.length; i++) {
        const d = pointToSegDist(mx, my, p.p[i - 1][0], p.p[i - 1][1], p.p[i][0], p.p[i][1]);
        if (d < bestD) { bestD = d; best = p; }
      }
    }
    return bestD <= 26 ? { piste: best, dist: bestD } : null;
  }

  function findNearestLift(mx, my) {
    let best = null, bestD = Infinity;
    for (const l of lifts) {
      const d = Math.hypot(l.mx - mx, l.my - my);
      if (d < bestD) { bestD = d; best = l; }
    }
    return best;
  }

  // =========================================================================
  // 2. LEAFLET MAP WITH DEEP ZOOM (maxZoom: 3.5) + VECTOR RENDERER
  // =========================================================================
  const bounds = [[0, 0], [proj.H, proj.W]];
  const map = L.map('map', {
    crs: L.CRS.Simple,
    minZoom: -2.0,
    maxZoom: 3.5,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 85,
    maxBounds: [[-350, -350], [proj.H + 350, proj.W + 350]],
    maxBoundsViscosity: 0.85,
    zoomControl: false,
    preferCanvas: true,
  });

  map.attributionControl.setPrefix('Vialattea Relief 3D v3 • DEM 30m + OSM • Hors-ligne');
  L.imageOverlay('./assets/vialattea-relief-3d-base.jpg', bounds).addTo(map);
  map.fitBounds(bounds);

  // =========================================================================
  // 3. CRISP VECTOR CANVAS OVERLAY FOR PISTES, LIFTS & DIRECTIONAL ARROWS
  //    Redrawn cleanly at screen pixel resolution on every zoom -> ZERO pixelation!
  // =========================================================================
  const vectorRenderer = L.canvas({ padding: 0.5 });

  // Draw pistes (white halo + colored centerline) as crisp Leaflet vector polylines
  const pisteLines = [];
  for (const p of pistes) {
    const latlngs = p.p.map(([x, y]) => [y, x]);
    const color = DIFF_COLOR[p.d] || '#dc2626';
    const isNamed = Boolean(p.n);

    // Subtle white halo
    L.polyline(latlngs, {
      renderer: vectorRenderer,
      color: 'rgba(255,255,255,0.85)',
      weight: isNamed ? 4.4 : 3.2,
      interactive: false,
    }).addTo(map);

    const line = L.polyline(latlngs, {
      renderer: vectorRenderer,
      color,
      weight: isNamed ? 2.4 : 1.6,
      opacity: 0.96,
    }).addTo(map);

    line.on('click', () => openPisteSheet(p));
    pisteLines.push({ p, line, color });
  }

  // Draw lifts (white halo + dark cable + station dots) as crisp vector polylines
  for (const l of lifts) {
    const latlngs = l.p.map(([x, y]) => [y, x]);
    L.polyline(latlngs, {
      renderer: vectorRenderer,
      color: 'rgba(255,255,255,0.9)',
      weight: 4.5,
      interactive: false,
    }).addTo(map);

    const line = L.polyline(latlngs, {
      renderer: vectorRenderer,
      color: '#0f172a',
      weight: 2.2,
    }).addTo(map);
    line.on('click', () => openLiftSheet(l));

    // Bottom & top station dots
    const p0 = l.p[0], p1 = l.p[l.p.length - 1];
    for (const pt of [p0, p1]) {
      L.circleMarker([pt[1], pt[0]], {
        renderer: vectorRenderer,
        radius: 3.2,
        color: '#ffffff',
        weight: 1.5,
        fillColor: '#0f172a',
        fillOpacity: 1,
        interactive: false,
      }).addTo(map);
    }
  }

  // Helper to sample a point + tangent angle at fraction frac (0..1) along polyline pts
  function samplePolyline(pts, frac) {
    let total = 0;
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      const len = Math.hypot(dx, dy);
      segs.push({ a: pts[i - 1], b: pts[i], dx, dy, len });
      total += len;
    }
    if (total < 1) return null;
    const target = total * frac;
    let acc = 0;
    for (const s of segs) {
      if (acc + s.len >= target || s === segs[segs.length - 1]) {
        const t = s.len > 0 ? Math.max(0, Math.min(1, (target - acc) / s.len)) : 0;
        return {
          x: s.a[0] + s.dx * t,
          y: s.a[1] + s.dy * t,
          angleDeg: (Math.atan2(-s.dy, s.dx) * 180) / Math.PI,
          total,
        };
      }
      acc += s.len;
    }
    return null;
  }

  // Directional arrows layer: uphill yellow arrows ▲ at 28% and 72% of each lift (never hidden under midpoint label!)
  const arrowLayer = L.layerGroup().addTo(map);
  for (const l of lifts) {
    const fracs = [0.28, 0.72];
    for (const f of fracs) {
      const sp = samplePolyline(l.p, f);
      if (!sp || (f === 0.72 && sp.total < 55)) continue;
      const icon = L.divIcon({
        className: 'dir-arrow-wrap',
        html: `<div class="lift-up-arrow" style="transform:translate(-50%,-50%) rotate(${sp.angleDeg.toFixed(1)}deg)"></div>`,
        iconSize: [0, 0],
      });
      L.marker([sp.y, sp.x], { icon, interactive: false, zIndexOffset: 200 }).addTo(arrowLayer);
    }
  }

  // Downhill filled arrows ▶ along EVERY piste (at 25% & 75%, or 20%/50%/80% on long pistes — never covered by midpoint pill!)
  const pisteArrowLayer = L.layerGroup().addTo(map);
  for (const p of pistes) {
    if (p.l < 28) continue;
    const color = DIFF_COLOR[p.d] || '#dc2626';
    const fracs = p.l > 240 ? [0.20, 0.68, 0.88] : p.l > 95 ? [0.26, 0.74] : [0.35];
    for (const f of fracs) {
      const sp = samplePolyline(p.p, f);
      if (!sp) continue;
      const icon = L.divIcon({
        className: 'dir-arrow-wrap',
        html: `<div class="piste-down-arrow" style="--pc:${color};transform:translate(-50%,-50%) rotate(${sp.angleDeg.toFixed(1)}deg)"></div>`,
        iconSize: [0, 0],
      });
      L.marker([sp.y, sp.x], { icon, interactive: false, zIndexOffset: 120 }).addTo(pisteArrowLayer);
    }
  }

  // =========================================================================
  // 4. ZOOM-ADAPTIVE LABELS (PEAKS, VILLAGES, LIFTS, AND PISTES)
  // =========================================================================
  // Villages
  for (const v of villages) {
    const icon = L.divIcon({
      className: 'lift-marker-wrap',
      html: `<div class="village-pill" style="--vc:${v.color}">${v.name} <span class="v-alt">${v.alt}</span></div>`,
      iconSize: [0, 0],
    });
    L.marker([v.y, v.x], { icon, interactive: false, zIndexOffset: 300 }).addTo(map);
  }

  // Peaks
  for (const pk of peaks) {
    const icon = L.divIcon({
      className: 'lift-marker-wrap',
      html: `<div class="peak-label">▲ ${pk.name} <span>${pk.alt} m</span></div>`,
      iconSize: [0, 0],
    });
    L.marker([pk.y, pk.x], { icon, interactive: false, zIndexOffset: 250 }).addTo(map);
  }

  // Lift name badges (scale smoothly with zoom!)
  const liftEntries = [];
  for (const l of lifts) {
    if (!l.name || l.name === 'magic_carpet' || l.name === 'platter' || l.name === 'drag_lift') continue;
    const numHtml = l.id ? `<span class="lift-pill-num">${l.id}</span>` : `<span class="lift-pill-num">▲</span>`;
    const elevHtml = `<span class="lift-pill-elev">${l.z0}→${l.z1}m</span>`;
    const icon = L.divIcon({
      className: 'lift-marker-wrap',
      html: `<div class="lift-pill lift-pill-3d" style="--c:${l.color}">${numHtml}<span class="lift-pill-name">${l.name}</span>${elevHtml}</div>`,
      iconSize: [0, 0],
    });
    const m = L.marker([l.my, l.mx], { icon, riseOnHover: true, zIndexOffset: 500 }).addTo(map);
    m.on('click', () => openLiftSheet(l));
    liftEntries.push({ lift: l, marker: m });
  }

  // Piste name badges (tier 1 = major long pistes visible at mid zoom, tier 2 = all named pistes at deep zoom)
  const namedPistes = pistes.filter((p) => p.n && p.l >= 45).sort((a, b) => b.l - a.l);
  const placedT1 = [];
  const placedT2 = [];
  for (const p of namedPistes) {
    const mid = p.p[Math.floor(p.p.length / 2)];
    const color = DIFF_COLOR[p.d] || '#dc2626';
    const isT1 = p.l >= 115 && !placedT1.some((b) => Math.hypot(b.x - mid[0], b.y - mid[1]) < 85);
    if (isT1) {
      placedT1.push({ x: mid[0], y: mid[1] });
    } else if (placedT2.some((b) => Math.hypot(b.x - mid[0], b.y - mid[1]) < 36)) {
      continue;
    }
    placedT2.push({ x: mid[0], y: mid[1] });

    const tierCls = isT1 ? 'piste-t1' : 'piste-t2';
    const icon = L.divIcon({
      className: 'lift-marker-wrap',
      html: `<div class="piste-pill ${tierCls}" style="--pc:${color}">${p.n}</div>`,
      iconSize: [0, 0],
    });
    const m = L.marker([mid[1], mid[0]], { icon, zIndexOffset: 150 }).addTo(map);
    m.on('click', () => openPisteSheet(p));
  }

  // Dynamic zoom scaling handler!
  function syncZoomScale() {
    const z = map.getZoom();
    const b = document.body;
    b.classList.remove('zoom-low', 'zoom-mid', 'zoom-high', 'zoom-ultra');
    if (z < -0.75) b.classList.add('zoom-low');
    else if (z < 0.25) b.classList.add('zoom-mid');
    else if (z < 1.5) b.classList.add('zoom-high');
    else b.classList.add('zoom-ultra');

    // Smooth font-scale multiplier from 0.72 (far out) to 1.38 (deep zoom!)
    const scale = Math.max(0.72, Math.min(1.38, 0.92 + z * 0.16));
    document.documentElement.style.setProperty('--zscale', scale.toFixed(3));
  }
  map.on('zoom zoomend', syncZoomScale);
  syncZoomScale();

  // Toggle names button
  const btnLabels = document.getElementById('btn-labels');
  let showLabels = true;
  btnLabels.addEventListener('click', () => {
    showLabels = !showLabels;
    btnLabels.classList.toggle('active', showLabels);
    document.body.classList.toggle('labels-hidden', !showLabels);
  });

  // =========================================================================
  // 5. BOTTOM SHEET FOR LIFTS & PISTES
  // =========================================================================
  const liftSheet = document.getElementById('lift-sheet');
  document.getElementById('sheet-close').addEventListener('click', () => liftSheet.classList.add('hidden'));

  function computeLiftStatus(hoursStr) {
    if (!hoursStr) return { text: 'Voir horaires station', cls: '' };
    if (hoursStr === 'SN') return { text: 'Selon enneigement (SN)', cls: 'status-soon' };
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

  function openLiftSheet(l) {
    const numEl = document.getElementById('sheet-num');
    numEl.textContent = l.id || '▲';
    numEl.style.background = l.color;
    document.getElementById('sheet-name').textContent = l.name;
    document.getElementById('sheet-sector').textContent = l.sectorTitle;
    document.getElementById('meta1-label').textContent = 'Type';
    document.getElementById('sheet-type').textContent = `${l.typeFr} (${l.type})`;
    document.getElementById('meta2-label').textContent = 'Dénivelé';
    const gain = Math.max(0, l.z1 - l.z0);
    document.getElementById('sheet-hours').textContent = `${l.z0} m → ${l.z1} m (+${gain} m)`;
    document.getElementById('meta3-label').textContent = 'Statut / Horaires';
    const st = computeLiftStatus(l.hours);
    const stEl = document.getElementById('sheet-status');
    stEl.textContent = st.text;
    stEl.className = st.cls;
    document.getElementById('meta4-label').textContent = 'Accès piétons';
    document.getElementById('sheet-ped').textContent = l.ped ? 'Oui — Piétons (P)' : 'Skieurs uniquement';
    liftSheet.classList.remove('hidden');
  }

  function openPisteSheet(p) {
    const color = DIFF_COLOR[p.d] || '#dc2626';
    const numEl = document.getElementById('sheet-num');
    numEl.textContent = (p.n || 'P').slice(0, 4);
    numEl.style.background = color;
    document.getElementById('sheet-name').textContent = p.f || p.n || 'Piste de ski';
    document.getElementById('sheet-sector').textContent = 'Piste de descente Vialattea';
    document.getElementById('meta1-label').textContent = 'Difficulté';
    document.getElementById('sheet-type').textContent = DIFF_LABEL[p.d] || 'Moyenne';
    document.getElementById('meta2-label').textContent = 'Sens';
    document.getElementById('sheet-hours').textContent = 'Descente (chevrons ›)';
    const mid = p.p[Math.floor(p.p.length / 2)];
    const nearL = findNearestLift(mid[0], mid[1]);
    document.getElementById('meta3-label').textContent = 'Remontée proche';
    const stEl = document.getElementById('sheet-status');
    stEl.className = '';
    stEl.textContent = nearL ? `${nearL.id ? '[' + nearL.id + '] ' : ''}${nearL.name}` : '—';
    document.getElementById('meta4-label').textContent = 'Source tracé';
    document.getElementById('sheet-ped').textContent = 'GPS exact (OSM + DEM)';
    liftSheet.classList.remove('hidden');
  }

  // =========================================================================
  // 6. SECTORS & SEARCH (LIFTS + PISTES)
  // =========================================================================
  const sectorChips = document.getElementById('sector-chips');
  for (const s of sectors) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.dataset.sector = s.id;
    btn.textContent = s.label;
    btn.style.borderLeft = `4px solid ${s.color}`;
    sectorChips.appendChild(btn);
  }
  sectorChips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    sectorChips.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    const sec = sectors.find((s) => s.id === btn.dataset.sector);
    if (!sec) map.flyToBounds(bounds, { duration: 0.6 });
    else map.flyToBounds(sec.bounds, { duration: 0.6, padding: [24, 24] });
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    sectorChips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.sector === 'all'));
    map.flyToBounds(bounds, { duration: 0.6 });
  });

  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');
  const searchClear = document.getElementById('search-clear');
  const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function renderSearch(q) {
    const clean = norm(q).trim();
    searchClear.classList.toggle('hidden', !clean);
    if (!clean) { searchResults.classList.add('hidden'); return; }

    const liftHits = lifts
      .filter((l) => norm(l.name).includes(clean) || norm(l.id) === clean)
      .slice(0, 7)
      .map((l) => ({ kind: 'lift', item: l }));

    const seenP = new Set();
    const pisteHits = [];
    for (const p of namedPistes) {
      if (!norm(p.n).includes(clean) && !norm(p.f).includes(clean)) continue;
      const key = `${p.n}_${p.d}`;
      if (seenP.has(key)) continue;
      seenP.add(key);
      pisteHits.push({ kind: 'piste', item: p });
      if (pisteHits.length >= 6) break;
    }

    const all = [...liftHits, ...pisteHits];
    if (!all.length) {
      searchResults.innerHTML = `<div class="search-item"><div class="search-sub">Aucun résultat pour « ${q} »</div></div>`;
    } else {
      searchResults.innerHTML = all
        .map((h, idx) => {
          if (h.kind === 'lift') {
            const l = h.item;
            return `<div class="search-item" data-idx="${idx}">
              <span class="search-num" style="background:${l.color}">${l.id || '▲'}</span>
              <div class="search-main"><div class="search-name">${l.name}</div>
              <div class="search-sub">Remontée • ${l.z0}→${l.z1} m • ${l.typeFr}</div></div></div>`;
          }
          const p = h.item;
          return `<div class="search-item" data-idx="${idx}">
            <span class="search-num" style="background:${DIFF_COLOR[p.d]}">${p.n.slice(0, 5)}</span>
            <div class="search-main"><div class="search-name">Piste ${p.f || p.n}</div>
            <div class="search-sub">${DIFF_LABEL[p.d]}</div></div></div>`;
        })
        .join('');
    }
    searchResults._hits = all;
    searchResults.classList.remove('hidden');
  }

  searchInput.addEventListener('input', (e) => renderSearch(e.target.value));
  searchClear.addEventListener('click', () => { searchInput.value = ''; renderSearch(''); searchInput.focus(); });
  searchResults.addEventListener('click', (e) => {
    const row = e.target.closest('.search-item');
    if (!row || row.dataset.idx == null) return;
    const hit = searchResults._hits[Number(row.dataset.idx)];
    if (!hit) return;
    searchResults.classList.add('hidden');
    searchInput.blur();
    if (hit.kind === 'lift') {
      map.flyTo([hit.item.my, hit.item.mx], 1.25, { duration: 0.65 });
      openLiftSheet(hit.item);
    } else {
      const mid = hit.item.p[Math.floor(hit.item.p.length / 2)];
      map.flyTo([mid[1], mid[0]], 1.5, { duration: 0.65 });
      openPisteSheet(hit.item);
    }
  });
  map.on('click', () => searchResults.classList.add('hidden'));

  // =========================================================================
  // 7. REAL-TIME EXACT 3D GPS TRACKING (100% OFFLINE)
  // =========================================================================
  const btnGps = document.getElementById('btn-gps');
  const gpsBanner = document.getElementById('gps-banner');
  const gpsBannerText = document.getElementById('gps-banner-text');

  let watchId = null, gpsMarker = null, gpsCircle = null, followGps = false;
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

  function updateGps(lat, lon, accuracy = 12, alt = null) {
    const pos = gpsTo3DMap(lat, lon, alt);
    if (!pos.inside) {
      showGpsBanner(`Hors du domaine Vialattea (${lat.toFixed(4)}, ${lon.toFixed(4)})`, 'error');
      return;
    }
    if (!gpsMarker) {
      gpsMarker = L.marker([pos.y, pos.x], { icon: gpsIcon, zIndexOffset: 2000 }).addTo(map);
    } else {
      gpsMarker.setLatLng([pos.y, pos.x]);
    }
    const rad = Math.max(10, Math.min(90, accuracy * 0.19));
    if (!gpsCircle) {
      gpsCircle = L.circle([pos.y, pos.x], {
        radius: rad, color: '#0284c7', weight: 1.5, fillColor: '#38bdf8', fillOpacity: 0.18,
      }).addTo(map);
    } else {
      gpsCircle.setLatLng([pos.y, pos.x]);
      gpsCircle.setRadius(rad);
    }

    const nearP = findNearestPiste(pos.x, pos.y);
    const nearL = findNearestLift(pos.x, pos.y);
    const pisteStr = nearP ? ` • Sur piste ${nearP.piste.n}` : nearL ? ` • Près de ${nearL.name}` : '';
    showGpsBanner(`GPS ±${Math.round(accuracy)} m • ${pos.elev} m${pisteStr}`);

    if (followGps) {
      map.flyTo([pos.y, pos.x], Math.max(map.getZoom(), 1.25), { duration: 0.65 });
      followGps = false;
    }
  }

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
      (p) => updateGps(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.coords.altitude),
      (err) => {
        showGpsBanner(
          err.code === 1 ? 'Autorisation GPS refusée' : err.code === 2 ? 'Signal GPS indisponible' : 'Délai GPS dépassé',
          'error'
        );
        btnGps.classList.remove('tracking');
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 }
    );
  });

  // Service worker registration for 100% offline use
  const toast = document.getElementById('toast');
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').then(() => {
      toast.textContent = 'Relief 3D prêt hors-ligne ✓';
      toast.classList.remove('hidden');
      setTimeout(() => toast.classList.add('hidden'), 3000);
    }).catch(() => {});
  }
})();
