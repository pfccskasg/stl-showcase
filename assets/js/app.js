import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { toCreasedNormals } from './vendor/BufferGeometryUtils.js';

const CFG = window.SITE_CONFIG;
const PAGE = window.PAGE_CONFIG || {};
const PRODUCTS = window.STORE_PRODUCTS || [];
const AUTHOR = CFG.author || 'KNSTNTN';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const money = (n) => {
  try {
    return new Intl.NumberFormat('ru-RU').format(n) + ' ' + CFG.currency;
  } catch (e) {
    return n + ' ' + CFG.currency;
  }
};
const isPlaceholder = (v) => !v || String(v).includes('your_nick') || String(v).includes('example.com');
const PAGE_KEY = PAGE.page === 'wax' ? 'wax' : 'main';
const PAYMENT_ENABLED = !!(CFG.payment && CFG.payment.enabled && !isPlaceholder(CFG.payment.url));

// Если платёжная ссылка ещё не подключена — «Купить» открывает Telegram-бота
// с deep-link на конкретный товар (бот сразу пришлёт карточку и примет заказ).
const botProductLink = (p) => {
  const base = CFG.contacts && CFG.contacts.telegram ? CFG.contacts.telegram : '';
  if (!base) return '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}start=p_${PAGE_KEY}_${p.id}`;
};
const buyUrl = (p) => {
  if (p && p.buyUrl) return p.buyUrl;
  return PAYMENT_ENABLED ? CFG.payment.url : botProductLink(p);
};
const buyLabel = () => (PAYMENT_ENABLED ? `Купить на ${CFG.payment.provider}` : 'Оформить в Telegram');
const buyNote = () =>
  PAYMENT_ENABLED
    ? CFG.payment.note
    : 'Нажмите кнопку — откроется Telegram-бот: он примет заказ, а мы свяжемся с вами, подтвердим детали и пришлём файл после оплаты.';
const findProduct = (id) => PRODUCTS.find((p) => p.id === id);

/* ========================================================================== Viewer */
class Viewer {
  constructor(container, { color = '#67e8f9', autoRotate = true, zoom = true } = {}) {
    this.container = container;
    this.disposed = false;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.classList.add('viewer-gl');
    this.renderer.domElement.setAttribute('aria-label', 'Интерактивная 3D-модель');
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.enableZoom = zoom;
    this.controls.autoRotate = autoRotate;
    this.controls.autoRotateSpeed = 1.7;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 6;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = Math.PI - 0.25;

    const hemi = new THREE.HemisphereLight(0xbfdbfe, 0x0b1220, 1.15);
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(2.6, 3.6, 4.2);
    const rim = new THREE.DirectionalLight(0x7dd3fc, 2.2);
    rim.position.set(-3.2, 1.6, -2.6);
    const warm = new THREE.DirectionalLight(0xffa25e, 1.1);
    warm.position.set(-2.2, -2.4, 2.4);
    this.scene.add(hemi, key, rim, warm);

    this.mesh = null;
    this.wire = null;
    this.loader = new STLLoader();

    this.resetView();
    this.resize();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(container);
    this._loop = this._loop.bind(this);
    this.renderer.setAnimationLoop(this._loop);
  }

  resetView() {
    this.camera.position.set(0, 0.6, 3.55);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  reset() {
    this.resetView();
  }

  setAutoRotate(v) {
    this.controls.autoRotate = !!v;
    if (!v) this.controls.update();
  }

  toggleWire() {
    if (!this.wire) return false;
    this.wire.visible = !this.wire.visible;
    return this.wire.visible;
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  load(url, color) {
    return new Promise((resolve, reject) => {
      this.loader.load(
        url,
        (geom) => {
          if (this.disposed) {
            geom.dispose();
            return;
          }
          // STL files are Z-up (as in CAD/slicers), three.js is Y-up
          geom.rotateX(-Math.PI / 2);
          geom.computeBoundingBox();
          // Center the model and fit its bounding SPHERE into the view —
          // this way it never gets clipped while the user rotates it.
          const c = new THREE.Vector3();
          geom.boundingBox.getCenter(c);
          geom.translate(-c.x, -c.y, -c.z);
          geom.computeBoundingSphere();
          const radius = (geom.boundingSphere && geom.boundingSphere.radius) || 1;
          const s = 0.92 / radius;
          geom.scale(s, s, s);
          // Smooth curved surfaces (round rings, cones, bevels), keep sharp creases crisp
          geom = toCreasedNormals(geom, THREE.MathUtils.degToRad(38));
          geom.computeBoundingSphere();

          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(color || '#9bd7ff'),
            metalness: 0.32,
            roughness: 0.4,
            flatShading: false
          });
          const mesh = new THREE.Mesh(geom, mat);

          const wireGeom = new THREE.WireframeGeometry(geom);
          const wire = new THREE.LineSegments(
            wireGeom,
            new THREE.LineBasicMaterial({ color: 0xa5f3fc, transparent: true, opacity: 0.35 })
          );
          wire.visible = false;
          mesh.add(wire);

          this.mesh = mesh;
          this.wire = wire;
          this.scene.add(mesh);
          this.resetView();
          resolve(geom);
        },
        undefined,
        (err) => reject(err)
      );
    });
  }

  _loop() {
    if (this.disposed) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._ro.disconnect();
    this.renderer.setAnimationLoop(null);
    if (this.mesh) {
      this.mesh.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/* ========================================================================== Config */
function applyConfig() {
  document.title = PAGE.title || `${CFG.brand} — ${CFG.tagline}`;
  $$('[data-brand]').forEach((el) => (el.textContent = CFG.brand));
  $$('[data-author]').forEach((el) => {
    el.textContent = AUTHOR;
    el.hidden = !CFG.author;
  });
  $$('[data-provider]').forEach((el) => (el.textContent = CFG.payment.provider));
  $$('[data-link]').forEach((a) => {
    const key = a.dataset.link;
    const val = CFG.contacts && CFG.contacts[key];
    if (isPlaceholder(val)) {
      a.hidden = true;
      return;
    }
    if (key === 'email') {
      a.href = 'mailto:' + val;
      a.removeAttribute('target');
    } else {
      a.href = val;
      a.target = '_blank';
      a.rel = 'noopener';
    }
  });
  const note = $('#demo-note');
  if (note) note.hidden = !CFG.demoMode;
  const year = $('#year');
  if (year) year.textContent = new Date().getFullYear();
  $$('[data-count-products]').forEach((el) => (el.textContent = PRODUCTS.length));
}

/* ========================================================================== Hero */
function initHero() {
  const holder = $('#hero-viewer');
  if (!holder) return;
  const p = findProduct(PAGE.heroProductId || CFG.heroProductId) || PRODUCTS[0];
  if (!p) return;

  const meta = $('#hero-model-name');
  if (meta) meta.textContent = `${p.title} · ${money(p.price)}`;

  const loading = $('#hero-loading');
  const fallback = $('#hero-fallback');
  const fail = (msg) => {
    if (loading) loading.textContent = msg;
    if (fallback) {
      fallback.src = p.preview;
      fallback.alt = p.title;
      fallback.hidden = false;
    }
  };

  try {
    const v = new Viewer(holder, { color: p.color, zoom: false, autoRotate: true });
    window.__heroViewer = v;
    v.load(p.stl, p.color)
      .then(() => loading && loading.classList.add('is-hidden'))
      .catch(() => fail('Не удалось загрузить 3D-модель'));
  } catch (e) {
    fail('3D-просмотр недоступен в этом браузере');
  }
}

/* ========================================================================== Catalog */
const state = { category: 'all', query: '' };

function renderChips() {
  const box = $('#category-chips');
  if (!box) return;
  const cats = ['all', ...new Set(PRODUCTS.map((p) => p.category))];
  box.innerHTML = cats
    .map((c) => {
      const label = c === 'all' ? 'Все модели' : c;
      const count = c === 'all' ? PRODUCTS.length : PRODUCTS.filter((p) => p.category === c).length;
      return `<button type="button" class="chip${c === state.category ? ' is-active' : ''}" data-cat="${esc(c)}" role="tab" aria-selected="${c === state.category}">${esc(label)} <span class="chip-count">${count}</span></button>`;
    })
    .join('');
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.category = btn.dataset.cat;
    $$('.chip', box).forEach((b) => {
      const on = b.dataset.cat === state.category;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on);
    });
    renderCatalog();
  });
}

function cardHTML(p) {
  const isExhibit = !!p.exhibit;
  const badgeLabel = p.badge || (isExhibit ? 'Экспонат' : '');
  const badgeCls = badgeLabel === 'Новинка' ? ' badge--new' : isExhibit ? ' badge--exhibit' : '';
  const badge = badgeLabel ? `<span class="badge${badgeCls}">${esc(badgeLabel)}</span>` : '';
  const old = p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : '';
  const size = (p.specs && p.specs[0] && p.specs[0].value) || '';
  const priceHtml = isExhibit
    ? `<span class="price-exhibit">Не продаётся</span>`
    : `<div class="price"><b>${money(p.price)}</b>${old}</div>`;
  const btn = isExhibit
    ? `<button type="button" class="btn btn-small btn-ghost" data-open="${esc(p.id)}">Подробнее</button>`
    : `<button type="button" class="btn btn-small btn-primary" data-buy="${esc(p.id)}">Купить</button>`;
  return `
    <article class="card${isExhibit ? ' card--exhibit' : ''}" data-id="${esc(p.id)}" tabindex="0" role="button" aria-label="${esc(p.title)} — открыть 3D-просмотр">
      <div class="card-media">
        ${badge}
        <img src="${esc(p.preview)}" alt="${esc(p.title)}" loading="lazy" width="400" height="300">
        <span class="card-hint">Покрутить в 3D</span>
      </div>
      <div class="card-body">
        <div class="card-top">
          <span class="chip-cat">${esc(p.category)}</span>
          <span class="card-size">${esc(size)}</span>
        </div>
        <h3>${esc(p.title)}</h3>
        <p>${esc(p.short)}</p>
        <div class="card-foot">
          ${priceHtml}
          ${btn}
        </div>
      </div>
    </article>`;
}

function renderCatalog() {
  const grid = $('#product-grid');
  const empty = $('#empty-state');
  if (!grid) return;
  const q = state.query;
  const list = PRODUCTS.filter((p) => {
    const okCat = state.category === 'all' || p.category === state.category;
    const hay = `${p.title} ${p.short} ${p.category} ${(p.specs || []).map((s) => s.value).join(' ')}`.toLowerCase();
    return okCat && (!q || hay.includes(q));
  });
  grid.innerHTML = list.map(cardHTML).join('');
  if (empty) empty.hidden = list.length > 0;
}

function initCatalog() {
  renderChips();
  renderCatalog();

  const grid = $('#product-grid');
  if (!grid) return;
  grid.addEventListener('click', (e) => {
    const buy = e.target.closest('[data-buy]');
    if (buy) {
      e.stopPropagation();
      const p = findProduct(buy.dataset.buy);
      if (p) window.open(buyUrl(p), '_blank', 'noopener');
      return;
    }
    const card = e.target.closest('.card');
    if (card) openProduct(card.dataset.id);
  });
  grid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.card');
    if (card && e.target === card) {
      e.preventDefault();
      openProduct(card.dataset.id);
    }
  });

  const search = $('#search-input');
  if (search) {
    search.addEventListener('input', () => {
      state.query = search.value.trim().toLowerCase();
      renderCatalog();
    });
  }
}

/* ========================================================================== Modal */
let modalViewer = null;
let lastFocused = null;

function setTool(el, on) {
  if (el) el.classList.toggle('is-active', on);
}

function openProduct(id) {
  const p = findProduct(id);
  const modal = $('#product-modal');
  if (!p || !modal) return;

  lastFocused = document.activeElement;

  $('#modal-cat').textContent = p.category;
  $('#modal-title').textContent = p.title;
  $('#modal-desc').textContent = p.description;
  $('#modal-specs').innerHTML = (p.specs || [])
    .map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`)
    .join('');
  const isExhibit = !!p.exhibit;
  $('#modal-price').textContent = isExhibit ? 'Экспонат' : money(p.price);
  const old = $('#modal-old');
  if (p.oldPrice && !isExhibit) {
    old.textContent = money(p.oldPrice);
    old.hidden = false;
  } else {
    old.hidden = true;
  }
  const buy = $('#modal-buy');
  const stl = $('#modal-stl');
  if (isExhibit) {
    buy.hidden = true;
    stl.hidden = true;
    $('#modal-note').textContent =
      p.note || 'Экспонат витрины — не продаётся.';
  } else {
    buy.hidden = false;
    stl.hidden = false;
    buy.href = buyUrl(p);
    buy.target = '_blank';
    buy.rel = 'noopener';
    buy.textContent = buyLabel();
    stl.href = p.stl;
    stl.setAttribute('download', p.stl.split('/').pop());
    $('#modal-note').textContent = buyNote();
  }

  modal.hidden = false;
  document.body.classList.add('modal-open');
  syncProductQuery(p.id);
  setTool($('#btn-autorotate'), true);
  setTool($('#btn-wire'), false);

  // viewer
  if (modalViewer) {
    modalViewer.dispose();
    modalViewer = null;
  }
  const holder = $('#modal-viewer');
  holder.innerHTML = '';
  const loading = $('#modal-loading');
  loading.textContent = 'Загружаем 3D-модель…';
  loading.classList.remove('is-hidden');
  try {
    modalViewer = new Viewer(holder, { color: p.color, zoom: true, autoRotate: true });
    requestAnimationFrame(() => modalViewer && modalViewer.resize());
    modalViewer
      .load(p.stl, p.color)
      .then(() => loading.classList.add('is-hidden'))
      .catch(() => (loading.textContent = 'Не удалось загрузить STL-файл'));
  } catch (e) {
    loading.textContent = '3D-просмотр недоступен в этом браузере';
  }

  $('.modal-close', modal).focus({ preventScroll: true });
}

function closeModal() {
  const modal = $('#product-modal');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  document.body.classList.remove('modal-open');
  if (modalViewer) {
    modalViewer.dispose();
    modalViewer = null;
  }
  const holder = $('#modal-viewer');
  if (holder) holder.innerHTML = '';
  syncProductQuery(null);
  if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus({ preventScroll: true });
}

function initModal() {
  const modal = $('#product-modal');
  if (!modal) return;
  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  const auto = $('#btn-autorotate');
  const wire = $('#btn-wire');
  const reset = $('#btn-reset');
  if (auto) {
    auto.addEventListener('click', () => {
      if (!modalViewer) return;
      const on = !auto.classList.contains('is-active');
      setTool(auto, on);
      modalViewer.setAutoRotate(on);
    });
  }
  if (wire) {
    wire.addEventListener('click', () => {
      if (!modalViewer) return;
      const on = modalViewer.toggleWire();
      setTool(wire, on);
    });
  }
  if (reset) {
    reset.addEventListener('click', () => {
      if (modalViewer) modalViewer.reset();
    });
  }
}

/* ========================================================================== Deep links */
// Ссылки вида ?product=<id> (например, из Telegram-бота) сразу открывают окно товара.
function syncProductQuery(id) {
  try {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('product', id);
    else url.searchParams.delete('product');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch (e) {
    /* ignore */
  }
}

function openFromQuery() {
  try {
    const id = new URLSearchParams(window.location.search).get('product');
    if (id && findProduct(id)) openProduct(id);
  } catch (e) {
    /* ignore */
  }
}

/* ========================================================================== Init */
applyConfig();
initHero();
initCatalog();
initModal();
openFromQuery();
