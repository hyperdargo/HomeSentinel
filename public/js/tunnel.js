// Hyperspace tunnel (signature effect 07), used as this page's ending:
// stars drift while you wait, speed up as you scroll into the footer,
// and jump to light speed when the site comes back, just before we send you there.

const FAR = 1000;

export function createTunnel(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return { warp: (done) => done(), setTone() {}, destroy() {} };

  const small = window.matchMedia('(max-width: 700px)').matches;
  const count = small ? 300 : 700;
  const stars = Array.from({ length: count }, () => spawn({}, Math.random() * FAR + 1));

  let w = 0;
  let h = 0;
  let focal = 0;
  let visible = false;
  let running = false;
  let scrollBoost = 0;
  let warpBoost = 0;
  let speed = 0.6;
  let tone = [255, 181, 71];
  let raf = 0;
  let slowFrames = 0;

  function spawn(s, z) {
    s.x = (Math.random() - 0.5) * 2000;
    s.y = (Math.random() - 0.5) * 2000;
    s.z = z;
    return s;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1 : 2);
    const rect = canvas.getBoundingClientRect();
    w = rect.width;
    h = rect.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    focal = Math.max(w, h) * 0.55;
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, w, h);
    if (reducedMotion) drawStatic();
  }

  function project(s) {
    return [(s.x / s.z) * focal + w / 2, (s.y / s.z) * focal + h / 2];
  }

  function drawStatic() {
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, w, h);
    for (const s of stars) {
      const [x, y] = project(s);
      const a = Math.min(1, 1.15 - s.z / FAR);
      ctx.fillStyle = `rgba(239,232,220,${a.toFixed(3)})`;
      ctx.fillRect(x, y, 1.4, 1.4);
    }
  }

  function frame(t0) {
    const start = performance.now();
    const target = 0.6 + scrollBoost * 14 + warpBoost;
    speed += (target - speed) * 0.08;
    const fast = Math.min(1, speed / 40);

    ctx.fillStyle = `rgba(5,5,5,${0.42 - fast * 0.22})`;
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';

    for (const s of stars) {
      const [px, py] = project(s);
      s.z -= speed;
      if (s.z < 1) {
        spawn(s, FAR);
        continue;
      }
      const [nx, ny] = project(s);
      const near = 1 - s.z / FAR;
      const alpha = Math.min(1, near + 0.15);
      // Warm white at rest, picking up the state colour at speed.
      const r = Math.round(239 + (tone[0] - 239) * fast);
      const g = Math.round(232 + (tone[1] - 232) * fast);
      const b = Math.round(220 + (tone[2] - 220) * fast);
      ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.6, near * 2.2);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(nx, ny);
      ctx.stroke();
    }

    // Budget guard: if frames are slow, thin the field.
    if (performance.now() - start > 20 && ++slowFrames > 30 && stars.length > 150) {
      stars.length = Math.floor(stars.length * 0.7);
      slowFrames = 0;
    }

    if (visible || warpBoost > 0) {
      raf = requestAnimationFrame(frame);
    } else {
      running = false;
    }
    return t0;
  }

  function play() {
    if (reducedMotion || running) return;
    running = true;
    raf = requestAnimationFrame(frame);
  }

  function onScroll() {
    const rect = canvas.getBoundingClientRect();
    const vh = window.innerHeight;
    // 0 when the footer top meets the viewport bottom, 1 when fully scrolled in.
    const progress = Math.min(1, Math.max(0, (vh - rect.top) / Math.max(1, rect.height)));
    scrollBoost = progress ** 3;
  }

  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) play();
  });
  io.observe(canvas);

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  window.addEventListener('scroll', onScroll, { passive: true });
  resize();
  onScroll();

  return {
    /** Jump to light speed, then call done(). Reduced motion: done() right away. */
    warp(done) {
      if (reducedMotion) {
        done();
        return;
      }
      canvas.scrollIntoView({ behavior: 'smooth', block: 'end' });
      warpBoost = 70;
      play();
      setTimeout(() => {
        const flash = document.createElement('div');
        flash.className = 'flash';
        document.body.append(flash);
        setTimeout(done, 450);
      }, 1500);
    },
    setTone(rgb) {
      tone = rgb;
    },
    destroy() {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener('scroll', onScroll);
    },
  };
}
