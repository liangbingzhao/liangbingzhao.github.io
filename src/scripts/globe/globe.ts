// Particle globe for the "Visitors around the world" section.
// Land is a field of dots that "denoise" into place the first time the globe is seen;
// countries with visitors light up in the accent colour, sized by visit count.
// Drag to spin; hover a marker for the country and its count.

interface Visitor {
  code: string;
  name: string;
  count: number;
}

interface Geo {
  land: number[];
  countries: Record<string, [number, number]>;
}

const DEG = Math.PI / 180;
const TILT = 18 * DEG; // look slightly from above: most visitors are in the north
const SPIN = 0.07; // rad/s when idle
const ENTRANCE = 1.8; // s

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function gauss(): number {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    dot: v('--text-3'),
    accent: v('--accent'),
    accent2: v('--accent-2'),
    line: v('--line-strong'),
    soft: v('--bg-soft'),
    elev: v('--bg-elev'),
  };
}

async function start(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { default: geo } = (await import('./geo.json')) as { default: Geo };
  const tip = canvas.parentElement?.querySelector<HTMLElement>('[data-globe-tip]') ?? null;
  const visitors: Visitor[] = JSON.parse(canvas.dataset.points ?? '[]');
  const max = Math.max(1, ...visitors.map((v) => v.count));
  const markers = visitors
    .filter((v) => geo.countries[v.code])
    .map((v, i) => {
      const [lat, lon] = geo.countries[v.code];
      return { ...v, lat: lat * DEG, lon: lon * DEG, r: 2.2 + 6.5 * Math.sqrt(v.count / max), phase: i * 0.61 };
    });

  // Land dots as unit-sphere coordinates, plus a random "noise" start offset each.
  const n = geo.land.length / 2;
  const lat = new Float32Array(n);
  const lon = new Float32Array(n);
  const ox = new Float32Array(n);
  const oy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lat[i] = geo.land[2 * i] * DEG;
    lon[i] = geo.land[2 * i + 1] * DEG;
    ox[i] = gauss() * 0.55;
    oy[i] = gauss() * 0.55;
  }

  let colors = readColors();
  let size = 0;
  let dpr = 1;
  let rot = -40 * DEG; // start with Europe / Middle East / Asia in view
  let vel = 0;
  let dragging = false;
  let lastX = 0;
  let born = -1;
  let running = false;
  let last = 0;
  let hover: (typeof markers)[number] | null = null;
  const pointer = { x: -1, y: -1 };

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    size = canvas.clientWidth;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    if (!running) draw(0);
  }

  // Unit sphere → rotated, tilted view coordinates. z > 0 faces the viewer.
  function project(la: number, lo: number, out: Float32Array) {
    const cl = Math.cos(la);
    const x = cl * Math.sin(lo + rot);
    const y = Math.sin(la);
    const z = cl * Math.cos(lo + rot);
    out[0] = x;
    out[1] = y * Math.cos(TILT) - z * Math.sin(TILT);
    out[2] = z * Math.cos(TILT) + y * Math.sin(TILT);
  }

  const p = new Float32Array(3);
  const BUCKETS = 6;
  const buckets: number[][] = Array.from({ length: BUCKETS }, () => []);

  function draw(time: number) {
    const s = size * dpr;
    const c = s / 2;
    const R = s * 0.42;
    const t = born < 0 ? 0 : reduceMotion ? 1 : Math.min(1, (time - born) / 1000 / ENTRANCE);
    const e = 1 - Math.pow(1 - t, 3);
    ctx!.clearRect(0, 0, s, s);

    // Sphere body: a soft disc with a faint rim.
    const g = ctx!.createRadialGradient(c - R * 0.35, c - R * 0.4, R * 0.1, c, c, R);
    g.addColorStop(0, colors.elev);
    g.addColorStop(1, colors.soft);
    ctx!.globalAlpha = 0.55 * e;
    ctx!.fillStyle = g;
    ctx!.beginPath();
    ctx!.arc(c, c, R, 0, Math.PI * 2);
    ctx!.fill();
    ctx!.globalAlpha = 0.9 * e;
    ctx!.strokeStyle = colors.line;
    ctx!.lineWidth = dpr;
    ctx!.stroke();

    // Land dots, bucketed by depth so each bucket is one fill.
    for (const b of buckets) b.length = 0;
    for (let i = 0; i < n; i++) {
      project(lat[i], lon[i], p);
      const x = c + (p[0] + ox[i] * (1 - e)) * R;
      const y = c - (p[1] + oy[i] * (1 - e)) * R;
      const depth = (p[2] + 1) / 2; // 0 back … 1 front
      const k = Math.min(BUCKETS - 1, Math.floor(depth * BUCKETS));
      buckets[k].push(x, y);
    }
    const dotR = Math.max(0.9, s / 420) * 1.05;
    ctx!.fillStyle = colors.dot;
    for (let k = 0; k < BUCKETS; k++) {
      const depth = (k + 0.5) / BUCKETS;
      ctx!.globalAlpha = depth < 0.5 ? 0.07 + depth * 0.12 : 0.2 + (depth - 0.5) * 1.4;
      ctx!.beginPath();
      const arr = buckets[k];
      const r = dotR * (0.75 + depth * 0.5);
      for (let j = 0; j < arr.length; j += 2) {
        ctx!.moveTo(arr[j] + r, arr[j + 1]);
        ctx!.arc(arr[j], arr[j + 1], r, 0, Math.PI * 2);
      }
      ctx!.fill();
    }

    // Visitor markers: front-facing only, with a slow pulse ring.
    hover = null;
    const sec = time / 1000;
    for (const m of markers) {
      project(m.lat, m.lon, p);
      if (p[2] <= 0.02) continue;
      const x = c + p[0] * R;
      const y = c - p[1] * R;
      const r = m.r * dpr * (0.6 + 0.4 * p[2]);
      const a = Math.min(1, p[2] * 2.5) * e;
      const pulse = reduceMotion ? 0.4 : (sec * 0.5 + m.phase) % 1;
      ctx!.globalAlpha = a * (1 - pulse) * 0.55;
      ctx!.strokeStyle = colors.accent;
      ctx!.lineWidth = 1.2 * dpr;
      ctx!.beginPath();
      ctx!.arc(x, y, r + pulse * 10 * dpr, 0, Math.PI * 2);
      ctx!.stroke();
      ctx!.globalAlpha = a * 0.9;
      ctx!.fillStyle = colors.accent;
      ctx!.beginPath();
      ctx!.arc(x, y, r, 0, Math.PI * 2);
      ctx!.fill();
      if (pointer.x >= 0 && Math.hypot(pointer.x * dpr - x, pointer.y * dpr - y) < r + 6 * dpr) {
        hover = m;
        ctx!.globalAlpha = a;
        ctx!.strokeStyle = colors.accent2;
        ctx!.lineWidth = 2 * dpr;
        ctx!.beginPath();
        ctx!.arc(x, y, r + 3 * dpr, 0, Math.PI * 2);
        ctx!.stroke();
        if (tip) {
          tip.style.left = `${x / dpr}px`;
          tip.style.top = `${y / dpr}px`;
        }
      }
    }
    ctx!.globalAlpha = 1;

    if (tip) {
      if (hover) {
        tip.hidden = false;
        tip.textContent = `${hover.name} · ${hover.count.toLocaleString('en-US')}`;
      } else tip.hidden = true;
    }
  }

  function frame(time: number) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (time - last) / 1000 || 0);
    last = time;
    if (born < 0) born = time;
    if (!dragging) {
      vel *= 0.94;
      rot += (reduceMotion ? 0 : SPIN) * dt + vel * dt;
    }
    draw(time);
  }

  function setRunning(on: boolean) {
    if (on === running) return;
    running = on;
    if (on) {
      last = performance.now();
      requestAnimationFrame(frame);
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    vel = 0;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    const step = (dx / size) * Math.PI;
    rot += step;
    vel = step * 60;
    if (!running) draw(performance.now());
  });
  const end = () => {
    dragging = false;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => {
    pointer.x = pointer.y = -1;
    if (!running) draw(performance.now());
  });

  let inView = true;
  const sync = () => setRunning(inView && document.visibilityState === 'visible');
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver((entries) => {
    inView = entries[0]?.isIntersecting ?? false;
    sync();
  }).observe(canvas);
  document.addEventListener('visibilitychange', sync);
  new MutationObserver(() => {
    colors = readColors();
    if (!running) draw(performance.now());
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
  resize();
}

// Load the map data only when the globe is about to scroll into view.
document.querySelectorAll<HTMLCanvasElement>('canvas[data-globe]').forEach((canvas) => {
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries[0]?.isIntersecting) return;
      io.disconnect();
      start(canvas);
    },
    { rootMargin: '400px 0px' },
  );
  io.observe(canvas);
});
