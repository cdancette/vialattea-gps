(() => {
  const D = window.VIALATTEA_3D;
  const { proj, dem, pistes, lifts, blds = [], rds = [], restos = [], peaks, villages, sectors } = D;

  const DIFF_COLOR = { n: '#16a34a', e: '#1d4ed8', i: '#dc2626', a: '#111827' };
  const DIFF_LABEL = { n: 'Verte (Très facile)', e: 'Bleue (Facile)', i: 'Rouge (Moyenne)', a: 'Noire (Difficile)' };

  // =========================================================================
  // 1. EXACT OFFLINE 3D PROJECTION & GEOMETRY HELPERS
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

  function samplePolyline(pts, frac) {
    let total = 0;
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      const len = Math.hypot(dx, dy);
      segs.push({ a: pts[i - 1], dx, dy, len });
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
          // Canvas Y is downward, Leaflet Y is upward -> invert dy for canvas rotation
          angle: Math.atan2(-s.dy, s.dx),
          total,
        };
      }
      acc += s.len;
    }
    return null;
  }

  // Precompute bounding boxes, arrows, and label tiers ONCE at startup for ultra-fast culling
  for (const p of pistes) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of p.p) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    p.bb = [minX, minY, maxX, maxY];
    p.color = DIFF_COLOR[p.d] || '#dc2626';
    p.arrows = [];
    if (p.l >= 28) {
      const fracs = p.l > 240 ? [0.20, 0.68, 0.88] : p.l > 95 ? [0.26, 0.74] : [0.35];
      for (const f of fracs) {
        const sp = samplePolyline(p.p, f);
        if (sp) p.arrows.push(sp);
      }
    }
    const mid = samplePolyline(p.p, 0.5) || { x: p.p[0][0], y: p.p[0][1] };
    p.mx = mid.x;
    p.my = mid.y;
  }

  const namedPistes = pistes.filter((p) => p.n && p.l >= 22).sort((a, b) => b.l - a.l);
  const t1Placed = [];
  for (const p of namedPistes) {
    const isT1 = p.l >= 110 && !t1Placed.some((b) => Math.hypot(b.mx - p.mx, b.my - p.my) < 85);
    p.tier = isT1 ? 1 : 2;
    if (isT1) t1Placed.push(p);
  }

  const SKIP_LIFT_NAMES = new Set(['magic_carpet', 'platter', 'drag_lift', 't-bar', 'chair_lift', 'gondola']);
  for (const l of lifts) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of l.p) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    l.bb = [minX, minY, maxX, maxY];
    l.showLabel = Boolean(l.name && !SKIP_LIFT_NAMES.has(l.name));
    const lMid = samplePolyline(l.p, 0.5);
    if (lMid) { l.mx = lMid.x; l.my = lMid.y; }
    l.arrows = [];
    for (const f of [0.28, 0.72]) {
      const sp = samplePolyline(l.p, f);
      if (sp && !(f === 0.72 && sp.total < 55)) l.arrows.push(sp);
    }
  }

  // Precompute bounding boxes for village buildings & roads for sub-millisecond viewport culling
  const bldItems = blds.map((pts) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return { pts, bb: [minX, minY, maxX, maxY] };
  });
  const rdItems = rds.map((r) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of r.p) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return { m: r.m, pts: r.p, bb: [minX, minY, maxX, maxY] };
  });

  function findNearestPiste(mx, my, maxDist = 26) {
    let best = null, bestD = Infinity;
    for (const p of pistes) {
      if (beginnerOnly && p.d !== 'n' && p.d !== 'e') continue;
      if (mx < p.bb[0] - maxDist || mx > p.bb[2] + maxDist || my < p.bb[1] - maxDist || my > p.bb[3] + maxDist) continue;
      for (let i = 1; i < p.p.length; i++) {
        const d = pointToSegDist(mx, my, p.p[i - 1][0], p.p[i - 1][1], p.p[i][0], p.p[i][1]);
        if (d < bestD) { bestD = d; best = p; }
      }
    }
    return bestD <= maxDist ? { piste: best, dist: bestD } : null;
  }

  function findNearestLift(mx, my) {
    let best = null, bestD = Infinity;
    for (const l of lifts) {
      if (!l.showLabel) continue;
      const d = Math.hypot(l.mx - mx, l.my - my);
      if (d < bestD) { bestD = d; best = l; }
    }
    return best;
  }

  // =========================================================================
  // 2. LEAFLET MAP (MAX ZOOM 3.5, ZERO DOM OVERHEAD)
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
  });

  map.attributionControl.setPrefix('Vialattea Relief 3D v18 • Hors-ligne');
  L.imageOverlay('./assets/vialattea-relief-3d-base.jpg?v=9', bounds).addTo(map);
  map.fitBounds(bounds);

  // =========================================================================
  // 3. SINGLE HIDPI 60 FPS VECTOR CANVAS LAYER (PISTES + LIFTS + ARROWS + LABELS)
  // =========================================================================
  let showLabels = true;
  let beginnerOnly = false;
  let hitLiftBoxes = []; // Screen-space hit boxes for instant tap selection
  let hitRestoBoxes = []; // Screen-space hit boxes for clickable mountain restaurants

  const VectorSkiLayer = L.Layer.extend({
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
      hitRestoBoxes = [];

      // Visible map-coordinate bounding box for instant culling
      const sw = m.layerPointToLatLng([ox - 40, oy + H + 40]);
      const ne = m.layerPointToLatLng([ox + W + 40, oy - 40]);
      const vMinX = sw.lng, vMaxX = ne.lng, vMinY = sw.lat, vMaxY = ne.lat;

      // Fast map -> canvas pixel conversion
      const p0 = m.latLngToLayerPoint([0, 0]);
      const p1 = m.latLngToLayerPoint([1000, 1000]);
      const scaleX = (p1.x - p0.x) / 1000;
      const scaleY = (p1.y - p0.y) / 1000;
      const baseX = p0.x - ox;
      const baseY = p0.y - oy;
      const toX = (mx) => baseX + mx * scaleX;
      const toY = (my) => baseY + my * scaleY;

      const zScale = Math.max(0.75, Math.min(1.38, 0.94 + z * 0.16));
      const pisteW = Math.max(1.5, Math.min(3.8, 2.2 + z * 0.35));
      const arrowSize = Math.max(5.5, Math.min(10.5, 7.2 + z * 0.9));

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // ---------------------------------------------------------------------
      // PASS 0: CRISP VECTOR VILLAGE ROADS & CHALETS (only when zoomed >= 0.35)
      // ---------------------------------------------------------------------
      if (z >= 0.35) {
        const rdAlpha = Math.min(0.82, 0.45 + (z - 0.35) * 0.35);
        // Minor streets
        ctx.strokeStyle = `rgba(255,255,255,${(rdAlpha * 0.8).toFixed(2)})`;
        ctx.lineWidth = Math.max(1.2, Math.min(3.0, 1.3 + z * 0.45));
        ctx.beginPath();
        for (const r of rdItems) {
          if (r.m || r.bb[2] < vMinX || r.bb[0] > vMaxX || r.bb[3] < vMinY || r.bb[1] > vMaxY) continue;
          ctx.moveTo(toX(r.pts[0][0]), toY(r.pts[0][1]));
          for (let i = 1; i < r.pts.length; i++) ctx.lineTo(toX(r.pts[i][0]), toY(r.pts[i][1]));
        }
        ctx.stroke();

        // Major village roads
        ctx.strokeStyle = `rgba(255,255,255,${rdAlpha.toFixed(2)})`;
        ctx.lineWidth = Math.max(2.0, Math.min(4.6, 2.0 + z * 0.7));
        ctx.beginPath();
        for (const r of rdItems) {
          if (!r.m || r.bb[2] < vMinX || r.bb[0] > vMaxX || r.bb[3] < vMinY || r.bb[1] > vMaxY) continue;
          ctx.moveTo(toX(r.pts[0][0]), toY(r.pts[0][1]));
          for (let i = 1; i < r.pts.length; i++) ctx.lineTo(toX(r.pts[i][0]), toY(r.pts[i][1]));
        }
        ctx.stroke();

        // Chalets & village buildings (single batched fill + stroke path -> < 1 ms!)
        ctx.fillStyle = 'rgba(236, 227, 213, 0.90)';
        ctx.strokeStyle = 'rgba(92, 80, 68, 0.72)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        for (const b of bldItems) {
          if (b.bb[2] < vMinX || b.bb[0] > vMaxX || b.bb[3] < vMinY || b.bb[1] > vMaxY) continue;
          const pts = b.pts;
          ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
          for (let i = 1; i < pts.length; i++) ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
      }

      // ---------------------------------------------------------------------
      // PASS 1: PISTES (white halo + colored centerline)
      // ---------------------------------------------------------------------
      const visiblePistes = [];
      for (const p of pistes) {
        if (beginnerOnly && p.d !== 'n' && p.d !== 'e') continue;
        if (p.bb[2] < vMinX || p.bb[0] > vMaxX || p.bb[3] < vMinY || p.bb[1] > vMaxY) continue;
        visiblePistes.push(p);
      }

      // White halos batched
      ctx.strokeStyle = 'rgba(255,255,255,0.86)';
      ctx.lineWidth = pisteW + 2.2;
      ctx.beginPath();
      for (const p of visiblePistes) {
        const pts = p.p;
        ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
        for (let i = 1; i < pts.length; i++) ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
      }
      ctx.stroke();

      // Colored centerlines grouped by color
      for (const diffKey of ['n', 'e', 'i', 'a']) {
        ctx.strokeStyle = DIFF_COLOR[diffKey];
        ctx.lineWidth = pisteW;
        ctx.beginPath();
        for (const p of visiblePistes) {
          if (p.d !== diffKey) continue;
          const pts = p.p;
          ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
          for (let i = 1; i < pts.length; i++) ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
        }
        ctx.stroke();
      }

      // ---------------------------------------------------------------------
      // PASS 2: FILLED DOWNHILL PISTE ARROWS (crisp triangle + white border)
      // ---------------------------------------------------------------------
      const showAllPisteArrows = z >= -0.75;
      for (const p of visiblePistes) {
        if (!showAllPisteArrows && p.l < 110) continue;
        for (const ar of p.arrows) {
          const sx = toX(ar.x), sy = toY(ar.y);
          if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(ar.angle);
          ctx.beginPath();
          ctx.moveTo(arrowSize * 0.72, 0);
          ctx.lineTo(-arrowSize * 0.52, -arrowSize * 0.56);
          ctx.lineTo(-arrowSize * 0.25, 0);
          ctx.lineTo(-arrowSize * 0.52, arrowSize * 0.56);
          ctx.closePath();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.0;
          ctx.stroke();
          ctx.fillStyle = p.color;
          ctx.fill();
          ctx.restore();
        }
      }

      // ---------------------------------------------------------------------
      // PASS 3: SKI LIFTS (halo + dark cable + station dots + yellow ▲ arrows)
      // ---------------------------------------------------------------------
      const visibleLifts = [];
      for (const l of lifts) {
        if (l.bb[2] < vMinX || l.bb[0] > vMaxX || l.bb[3] < vMinY || l.bb[1] > vMaxY) continue;
        visibleLifts.push(l);
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = pisteW + 2.4;
      ctx.beginPath();
      for (const l of visibleLifts) {
        const pts = l.p;
        ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
        for (let i = 1; i < pts.length; i++) ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
      }
      ctx.stroke();

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(1.8, pisteW * 0.9);
      ctx.beginPath();
      for (const l of visibleLifts) {
        const pts = l.p;
        ctx.moveTo(toX(pts[0][0]), toY(pts[0][1]));
        for (let i = 1; i < pts.length; i++) ctx.lineTo(toX(pts[i][0]), toY(pts[i][1]));
      }
      ctx.stroke();

      // Station dots & yellow uphill arrows
      for (const l of visibleLifts) {
        for (const pt of [l.p[0], l.p[l.p.length - 1]]) {
          const sx = toX(pt[0]), sy = toY(pt[1]);
          ctx.beginPath();
          ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        const laSize = arrowSize * 1.15;
        for (const ar of l.arrows) {
          const sx = toX(ar.x), sy = toY(ar.y);
          if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(ar.angle);
          ctx.beginPath();
          ctx.moveTo(laSize * 0.72, 0);
          ctx.lineTo(-laSize * 0.55, -laSize * 0.55);
          ctx.lineTo(-laSize * 0.22, 0);
          ctx.lineTo(-laSize * 0.55, laSize * 0.55);
          ctx.closePath();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.8;
          ctx.stroke();
          ctx.fillStyle = '#f59e0b';
          ctx.fill();
          ctx.restore();
        }
      }

      // Helper for crisp rounded rectangles on Canvas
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

      // Helper: find true arc-length midpoint(s) strictly along the visible screen portion of a polyline!
      function getVisibleAnchors(pts, repeatPx = 0) {
        const vis = [];
        for (let i = 0; i < pts.length; i++) {
          const sx = toX(pts[i][0]), sy = toY(pts[i][1]);
          if (sx >= 24 && sx <= W - 24 && sy >= 96 && sy <= H - 64) {
            vis.push([sx, sy]);
          }
        }
        if (vis.length === 0) return [];
        if (vis.length === 1) return [vis[0]];
        const segs = [];
        let vLen = 0;
        for (let i = 1; i < vis.length; i++) {
          const dx = vis[i][0] - vis[i - 1][0], dy = vis[i][1] - vis[i - 1][1];
          const len = Math.hypot(dx, dy);
          segs.push({ a: vis[i - 1], dx, dy, len });
          vLen += len;
        }
        if (vLen < 28) return [];
        const atFrac = (frac) => {
          const target = vLen * frac;
          let acc = 0;
          for (const s of segs) {
            if (acc + s.len >= target || s === segs[segs.length - 1]) {
              const t = s.len > 0 ? Math.max(0, Math.min(1, (target - acc) / s.len)) : 0;
              return [s.a[0] + s.dx * t, s.a[1] + s.dy * t];
            }
            acc += s.len;
          }
          return vis[0];
        };
        if (repeatPx > 0 && vLen > repeatPx * 1.6) {
          return [atFrac(0.25), atFrac(0.75)];
        }
        return [atFrac(0.5)];
      }

      // ---------------------------------------------------------------------
      // PASS 4: ZOOM-ADAPTIVE PISTE NAME PILLS (anchored on visible screen path!)
      // ---------------------------------------------------------------------
      const placedBoxes = [];
      if (showLabels && z >= -1.1) {
        const pFont = Math.round(9.2 * zScale * 10) / 10;
        ctx.font = `700 ${pFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (const p of namedPistes) {
          if (beginnerOnly && p.d !== 'n' && p.d !== 'e') continue;
          if (z < -0.55 && p.tier !== 1) continue;
          if (p.bb[2] < vMinX || p.bb[0] > vMaxX || p.bb[3] < vMinY || p.bb[1] > vMaxY) continue;
          const anchors = z >= 0.25 ? getVisibleAnchors(p.p, 300) : [[toX(p.mx), toY(p.my)]];
          const tw = ctx.measureText(p.n).width + 10;
          const th = pFont + 6;

          for (const [sx, sy] of anchors) {
            if (sx < 16 || sx > W - 16 || sy < 86 || sy > H - 40) continue;
            if (placedBoxes.some((b) => Math.abs(b.x - sx) < (b.w + tw) / 2 + 6 && Math.abs(b.y - sy) < (b.h + th) / 2 + 5)) {
              continue;
            }
            placedBoxes.push({ x: sx, y: sy, w: tw, h: th });

            fillRoundRect(sx - tw / 2, sy - th / 2, tw, th, 4);
            ctx.fillStyle = p.color;
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.95)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.fillText(p.n, sx, sy + 0.5);
          }
        }
      }

      // ---------------------------------------------------------------------
      // PASS 5: ZOOM-ADAPTIVE LIFT BADGES (stay in view even at deep zoom!)
      // ---------------------------------------------------------------------
      const lFont = Math.round(9.6 * zScale * 10) / 10;
      const showLiftNames = showLabels && z >= -0.75;
      const showLiftElev = showLabels && z >= 1.4;

      for (const l of visibleLifts) {
        if (!l.showLabel) continue;
        let sx = toX(l.mx), sy = toY(l.my);
        // If global midpoint scrolled off-screen at deep zoom, anchor on visible segment of the lift!
        if (z >= 0.75 && (sx < 30 || sx > W - 30 || sy < 100 || sy > H - 60)) {
          const va = getVisibleAnchors(l.p, 0);
          if (va.length > 0) { sx = va[0][0]; sy = va[0][1]; }
        }
        if (sx < -60 || sx > W + 60 || sy < -30 || sy > H + 30) continue;

        const numStr = l.id || '▲';
        ctx.font = `800 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
        const numW = Math.max(18, ctx.measureText(numStr).width + 8);
        const h = lFont + 7;

        let totalW = numW;
        let nameW = 0, elevW = 0;
        const elevStr = showLiftElev ? `${l.z0}→${l.z1}m` : '';
        if (showLiftNames) {
          ctx.font = `700 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
          nameW = ctx.measureText(l.name).width + 9;
          totalW += nameW;
          if (elevStr) {
            ctx.font = `600 ${lFont * 0.82}px -apple-system, BlinkMacSystemFont, sans-serif`;
            elevW = ctx.measureText(elevStr).width + 6;
            totalW += elevW;
          }
        }

        const bx = sx - totalW / 2;
        const by = sy - h / 2;

        // Store screen hit box for instant tap detection
        hitLiftBoxes.push({ lift: l, x1: bx + ox, y1: by + oy, x2: bx + totalW + ox, y2: by + h + oy });

        // Crisp white pill + colored border
        fillRoundRect(bx, by, totalW, h, showLiftNames ? 4 : h / 2);
        ctx.fillStyle = 'rgba(255,255,255,0.96)';
        ctx.fill();
        ctx.strokeStyle = l.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Left colored number chip
        fillRoundRect(bx, by, numW, h, showLiftNames ? 3 : h / 2);
        ctx.fillStyle = l.color;
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(numStr, bx + numW / 2, sy + 0.5);

        if (showLiftNames) {
          ctx.textAlign = 'left';
          ctx.font = `700 ${lFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.fillStyle = '#0f1c2e';
          ctx.fillText(l.name, bx + numW + 4.5, sy + 0.5);
          if (elevStr) {
            ctx.font = `600 ${lFont * 0.82}px -apple-system, BlinkMacSystemFont, sans-serif`;
            ctx.fillStyle = '#475569';
            ctx.fillText(elevStr, bx + numW + nameW + 1, sy + 0.5);
          }
        }
      }

      // ---------------------------------------------------------------------
      // PASS 5B: MOUNTAIN RESTAURANTS & REFUGES (amber badges, clickable!)
      // ---------------------------------------------------------------------
      if (showLabels && z >= 0.0) {
        const rFont = Math.round(8.8 * zScale * 10) / 10;
        ctx.font = `700 ${rFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';

        for (const r of restos) {
          if (!r.hi && z < 1.0) continue; // Show altitude refuges at mid zoom, village spots at deep zoom
          if (r.x < vMinX || r.x > vMaxX || r.y < vMinY || r.y > vMaxY) continue;
          const sx = toX(r.x), sy = toY(r.y);
          if (sx < 24 || sx > W - 24 || sy < 92 || sy > H - 48) continue;

          const label = `🍽 ${r.n}`;
          const tw = ctx.measureText(label).width + 10;
          const th = rFont + 6;
          if (placedBoxes.some((b) => Math.abs(b.x - sx) < (b.w + tw) / 2 + 5 && Math.abs(b.y - sy) < (b.h + th) / 2 + 4)) {
            continue;
          }
          // Avoid overlapping lift badges too
          if (hitLiftBoxes.some((b) => sx + tw / 2 > b.x1 - ox - 3 && sx - tw / 2 < b.x2 - ox + 3 && sy + th / 2 > b.y1 - oy - 3 && sy - th / 2 < b.y2 - oy + 3)) {
            continue;
          }
          placedBoxes.push({ x: sx, y: sy, w: tw, h: th });

          const bx = sx - tw / 2, by = sy - th / 2;
          hitRestoBoxes.push({ resto: r, x1: bx + ox, y1: by + oy, x2: bx + tw + ox, y2: by + th + oy });

          fillRoundRect(bx, by, tw, th, 4);
          ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
          ctx.fill();
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.fillStyle = '#92400e';
          ctx.fillText(label, bx + 5, sy + 0.5);
        }
      }

      // ---------------------------------------------------------------------
      // PASS 6: PEAKS & VILLAGES
      // ---------------------------------------------------------------------
      const pkFont = Math.round(10.5 * zScale * 10) / 10;
      ctx.font = `800 ${pkFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const pk of peaks) {
        if (pk.x < vMinX || pk.x > vMaxX || pk.y < vMinY || pk.y > vMaxY) continue;
        const sx = toX(pk.x), sy = toY(pk.y);
        const txt = `▲ ${pk.name} (${pk.alt} m)`;
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = 3.5;
        ctx.strokeText(txt, sx, sy - 8);
        ctx.fillStyle = '#0F243E';
        ctx.fillText(txt, sx, sy - 8);
      }

      const vFont = Math.round(11 * zScale * 10) / 10;
      ctx.font = `800 ${vFont}px -apple-system, BlinkMacSystemFont, sans-serif`;
      for (const v of villages) {
        if (v.x < vMinX || v.x > vMaxX || v.y < vMinY || v.y > vMaxY) continue;
        const sx = toX(v.x), sy = toY(v.y);
        const txt = `${v.name} • ${v.alt}`;
        const tw = ctx.measureText(txt).width + 14;
        const th = vFont + 8;
        fillRoundRect(sx - tw / 2, sy - th / 2, tw, th, 5);
        ctx.fillStyle = v.color;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(txt, sx, sy + 0.5);
      }
    },
  });

  const skiLayer = new VectorSkiLayer().addTo(map);

  // Instant tap hit-testing on the Canvas layer
  map.on('click', (e) => {
    searchResults.classList.add('hidden');
    const lp = e.layerPoint;

    // 1. Check lift badge hit boxes first
    for (let i = hitLiftBoxes.length - 1; i >= 0; i--) {
      const b = hitLiftBoxes[i];
      if (lp.x >= b.x1 - 4 && lp.x <= b.x2 + 4 && lp.y >= b.y1 - 4 && lp.y <= b.y2 + 4) {
        openLiftSheet(b.lift);
        return;
      }
    }

    // 1B. Check restaurant badge hit boxes
    for (let i = hitRestoBoxes.length - 1; i >= 0; i--) {
      const b = hitRestoBoxes[i];
      if (lp.x >= b.x1 - 4 && lp.x <= b.x2 + 4 && lp.y >= b.y1 - 4 && lp.y <= b.y2 + 4) {
        openRestoSheet(b.resto);
        return;
      }
    }

    // 2. Check proximity to lift cables
    const mx = e.latlng.lng, my = e.latlng.lat;
    const tol = Math.max(8, 18 / Math.pow(2, map.getZoom()));
    let bestL = null, bestLD = Infinity;
    for (const l of lifts) {
      if (mx < l.bb[0] - tol || mx > l.bb[2] + tol || my < l.bb[1] - tol || my > l.bb[3] + tol) continue;
      for (let i = 1; i < l.p.length; i++) {
        const d = pointToSegDist(mx, my, l.p[i - 1][0], l.p[i - 1][1], l.p[i][0], l.p[i][1]);
        if (d < bestLD) { bestLD = d; bestL = l; }
      }
    }
    if (bestL && bestLD <= tol * 0.85) {
      openLiftSheet(bestL);
      return;
    }

    // 3. Check proximity to pistes
    const hitP = findNearestPiste(mx, my, tol);
    if (hitP) openPisteSheet(hitP.piste);
  });

  // Toggle beginner-only mode (green + blue pistes only)
  const btnBeginner = document.getElementById('btn-beginner');
  btnBeginner.addEventListener('click', () => {
    beginnerOnly = !beginnerOnly;
    btnBeginner.classList.toggle('active', beginnerOnly);
    skiLayer._draw();
  });

  // Toggle names button
  const btnLabels = document.getElementById('btn-labels');
  btnLabels.addEventListener('click', () => {
    showLabels = !showLabels;
    btnLabels.classList.toggle('active', showLabels);
    skiLayer._draw();
  });

  // =========================================================================
  // 4. BOTTOM SHEET FOR LIFTS & PISTES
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

  function openRestoSheet(r) {
    const numEl = document.getElementById('sheet-num');
    numEl.textContent = '🍽';
    numEl.style.background = '#d97706';
    document.getElementById('sheet-name').textContent = r.n;
    document.getElementById('sheet-sector').textContent = r.hi ? 'Restaurant / Refuge d\'altitude' : 'Restaurant / Bar station';
    document.getElementById('meta1-label').textContent = 'Catégorie';
    document.getElementById('sheet-type').textContent = r.k;
    document.getElementById('meta2-label').textContent = 'Altitude';
    document.getElementById('sheet-hours').textContent = `${r.z} m`;
    const nearL = findNearestLift(r.x, r.y);
    document.getElementById('meta3-label').textContent = 'Remontée proche';
    const stEl = document.getElementById('sheet-status');
    stEl.className = '';
    stEl.textContent = nearL ? `${nearL.id ? '[' + nearL.id + '] ' : ''}${nearL.name}` : '—';
    document.getElementById('meta4-label').textContent = 'Accès';
    document.getElementById('sheet-ped').textContent = r.hi ? 'Skis aux pieds' : 'Village / Front de neige';
    liftSheet.classList.remove('hidden');
  }

  function openPisteSheet(p) {
    const numEl = document.getElementById('sheet-num');
    numEl.textContent = (p.n || 'P').slice(0, 4);
    numEl.style.background = p.color;
    document.getElementById('sheet-name').textContent = p.f || p.n || 'Piste de ski';
    document.getElementById('sheet-sector').textContent = 'Piste de descente Vialattea';
    document.getElementById('meta1-label').textContent = 'Difficulté';
    document.getElementById('sheet-type').textContent = DIFF_LABEL[p.d] || 'Moyenne';
    document.getElementById('meta2-label').textContent = 'Sens';
    document.getElementById('sheet-hours').textContent = 'Descente (flèches ▶)';
    const nearL = findNearestLift(p.mx, p.my);
    document.getElementById('meta3-label').textContent = 'Remontée proche';
    const stEl = document.getElementById('sheet-status');
    stEl.className = '';
    stEl.textContent = nearL ? `${nearL.id ? '[' + nearL.id + '] ' : ''}${nearL.name}` : '—';
    document.getElementById('meta4-label').textContent = 'Source tracé';
    document.getElementById('sheet-ped').textContent = 'GPS exact (OSM + DEM)';
    liftSheet.classList.remove('hidden');
  }

  // =========================================================================
  // 5. SECTORS & SEARCH (LIFTS + PISTES)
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
    const btn = e.target.closest('.chip[data-sector]');
    if (!btn) return;
    sectorChips.querySelectorAll('.chip[data-sector]').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    const sec = sectors.find((s) => s.id === btn.dataset.sector);
    if (!sec) map.flyToBounds(bounds, { duration: 0.55 });
    else map.flyToBounds(sec.bounds, { duration: 0.55, padding: [24, 24] });
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    sectorChips.querySelectorAll('.chip[data-sector]').forEach((c) => c.classList.toggle('active', c.dataset.sector === 'all'));
    map.flyToBounds(bounds, { duration: 0.55 });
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
      .filter((l) => l.showLabel && (norm(l.name).includes(clean) || norm(l.id) === clean))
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

    const restoHits = restos
      .filter((r) => norm(r.n).includes(clean))
      .slice(0, 5)
      .map((r) => ({ kind: 'resto', item: r }));

    const all = [...liftHits, ...pisteHits, ...restoHits];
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
          if (h.kind === 'resto') {
            const r = h.item;
            return `<div class="search-item" data-idx="${idx}">
              <span class="search-num" style="background:#d97706">🍽</span>
              <div class="search-main"><div class="search-name">${r.n}</div>
              <div class="search-sub">${r.k} • ${r.z} m</div></div></div>`;
          }
          const p = h.item;
          return `<div class="search-item" data-idx="${idx}">
            <span class="search-num" style="background:${p.color}">${p.n.slice(0, 5)}</span>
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
      map.flyTo([hit.item.my, hit.item.mx], 1.25, { duration: 0.6 });
      openLiftSheet(hit.item);
    } else if (hit.kind === 'resto') {
      map.flyTo([hit.item.y, hit.item.x], 1.5, { duration: 0.6 });
      openRestoSheet(hit.item);
    } else {
      map.flyTo([hit.item.my, hit.item.mx], 1.5, { duration: 0.6 });
      openPisteSheet(hit.item);
    }
  });

  // =========================================================================
  // 6. REAL-TIME EXACT 3D GPS TRACKING (100% OFFLINE)
  // =========================================================================
  const btnGps = document.getElementById('btn-gps');
  const btnShare = document.getElementById('btn-share');
  const gpsBanner = document.getElementById('gps-banner');
  const gpsBannerText = document.getElementById('gps-banner-text');

  let watchId = null, gpsMarker = null, gpsCircle = null, followGps = false;
  let lastGps = null; // { lat, lon, elev, place }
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

  function showToastMsg(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    setTimeout(() => t.classList.add('hidden'), 2800);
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
    const place = nearP ? `Sur piste ${nearP.piste.n}` : nearL ? `Près de ${nearL.name}` : 'Vialattea';
    lastGps = { lat, lon, elev: pos.elev, place };
    btnShare.classList.remove('hidden');
    showGpsBanner(`GPS ±${Math.round(accuracy)} m • ${pos.elev} m • ${place}`);

    if (followGps) {
      map.flyTo([pos.y, pos.x], Math.max(map.getZoom(), 1.25), { duration: 0.6 });
      followGps = false;
    }
  }

  btnShare.addEventListener('click', async () => {
    if (!lastGps) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const url = `${location.origin}${location.pathname}?pin=${lastGps.lat.toFixed(5)},${lastGps.lon.toFixed(5)}&t=${hh}:${mm}`;
    const text = `Ma position sur la Vialattea (${lastGps.elev} m • ${lastGps.place}, ${hh}:${mm})`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Position Vialattea', text, url }); return; } catch (_) {}
    }
    try {
      await navigator.clipboard.writeText(url);
      showToastMsg('Lien de position copié ✓');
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
    const pos = gpsTo3DMap(lat, lon);
    if (!pos.inside) return;

    const label = timeStr ? `📍 ${nameStr} (${timeStr})` : `📍 ${nameStr}`;
    const pinIcon = L.divIcon({
      className: 'shared-pin-wrap',
      html: `<div class="shared-pin"><span class="shared-pin-badge">${label}</span><span class="shared-pin-dot"></span></div>`,
      iconSize: [0, 0],
    });
    L.marker([pos.y, pos.x], { icon: pinIcon, zIndexOffset: 1900 }).addTo(map);
    const nearP = findNearestPiste(pos.x, pos.y);
    const nearL = findNearestLift(pos.x, pos.y);
    const where = nearP ? ` • Sur piste ${nearP.piste.n}` : nearL ? ` • Près de ${nearL.name}` : '';
    showGpsBanner(`${label} • ${pos.elev} m${where}`, 'demo');
    setTimeout(() => map.flyTo([pos.y, pos.x], 1.5, { duration: 0.7 }), 200);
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

  // Service worker registration (bypass HTTP cache for sw.js + auto-reload when a new version activates)
  const toast = document.getElementById('toast');
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update();
      toast.textContent = 'Relief 3D prêt hors-ligne ✓';
      toast.classList.remove('hidden');
      setTimeout(() => toast.classList.add('hidden'), 2600);
    }).catch(() => {});
  }
})();
