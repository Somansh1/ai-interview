/**
 * orb.js — Animated particle sphere for Aaliya (the AI interviewer)
 * States: idle | listening | speaking
 * Uses canvas 2D with Fibonacci sphere distribution + 3D projection
 *
 * Color palette: warm editorial — terracotta, amber, deep rose
 * (matches the Vintage Editorial design system)
 */

class ParticleOrb {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.state = 'idle';
    this.ry = 0; // Y rotation angle
    this.rx = 0; // X rotation angle
    this.time = 0;
    this.animFrame = null;

    this._buildParticles(700);
    this._startLoop();
  }

  _buildParticles(N) {
    const phi = Math.PI * (3 - Math.sqrt(5)); // golden angle
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2; // -1 to 1
      const radius = Math.sqrt(1 - y * y);
      const theta = phi * i;
      const R = 145 + Math.random() * 10; // sphere radius in px

      // Compute position on sphere
      const x = Math.cos(theta) * radius * R;
      const z = Math.sin(theta) * radius * R;
      const bY = y * R;

      // Color: warm editorial palette — terracotta, amber, deep rose
      const t = Math.random();
      let color;
      if (t < 0.30)      color = { r: 196, g: 77, b: 43 };    // terracotta
      else if (t < 0.55) color = { r: 184, g: 134, b: 11 };   // dark goldenrod
      else if (t < 0.75) color = { r: 168, g: 100, b: 78 };   // warm brown
      else if (t < 0.90) color = { r: 210, g: 140, b: 100 };  // soft peach
      else               color = { r: 140, g: 100, b: 80 };   // muted umber

      this.particles.push({
        bx: x, by: bY, bz: z,   // base position
        color,
        size: 0.9 + Math.random() * 1.2,
        phase: Math.random() * Math.PI * 2,
        speed: 0.6 + Math.random() * 0.8,
      });
    }
  }

  setState(state) {
    if (this.state !== state) {
      this.state = state;
    }
  }

  _rotateY(x, y, z, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return { x: x * cos - z * sin, y, z: x * sin + z * cos };
  }

  _rotateX(x, y, z, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return { x, y: y * cos - z * sin, z: y * sin + z * cos };
  }

  _startLoop() {
    const step = () => {
      this._draw();
      this.animFrame = requestAnimationFrame(step);
    };
    step();
  }

  _draw() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2;
    const cy = H / 2;
    const t = this.time;

    ctx.clearRect(0, 0, W, H);
    this.time += 0.016;

    // Rotation speed by state
    const speedMap = { idle: 0.004, listening: 0.009, speaking: 0.018 };
    this.ry += speedMap[this.state] || 0.004;
    this.rx += (speedMap[this.state] || 0.004) * 0.3;

    // Project particles
    const projected = this.particles.map(p => {
      let { bx, by, bz } = p;

      // Deform sphere based on state
      if (this.state === 'speaking') {
        const wave = Math.sin(t * 4 + p.phase) * 28;
        const rf = (145 + wave) / 145;
        bx *= rf; by *= rf; bz *= rf;
      } else if (this.state === 'listening') {
        const breathe = Math.sin(t * 1.8 + p.phase) * 12;
        const rf = (145 + breathe) / 145;
        bx *= rf; by *= rf; bz *= rf;
      }

      // Apply rotations
      let pos = this._rotateY(bx, by, bz, this.ry);
      pos = this._rotateX(pos.x, pos.y, pos.z, this.rx);

      // Perspective projection
      const fov = 320;
      const depth = fov / (fov + pos.z + 150);

      return {
        sx: cx + pos.x * depth,
        sy: cy + pos.y * depth,
        depth,
        rz: pos.z,
        color: p.color,
        size: p.size * depth,
        phase: p.phase,
      };
    });

    // Sort by Z (back to front)
    projected.sort((a, b) => a.rz - b.rz);

    // Draw all particles
    for (const p of projected) {
      const { r, g, b } = p.color;
      const alpha = Math.max(0.05, Math.min(1, p.depth * 0.9));
      let sz = Math.max(0.4, p.size);

      if (this.state === 'speaking') {
        sz *= 1 + Math.abs(Math.sin(t * 5 + p.phase)) * 0.5;
      }

      ctx.beginPath();
      ctx.arc(p.sx, p.sy, sz, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
      ctx.fill();

      // Soft glow on near particles
      if (p.depth > 0.72 && this.state !== 'idle') {
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, sz * 3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${(alpha * 0.12).toFixed(2)})`;
        ctx.fill();
      }
    }

    // Central ambient glow — warm tones
    let glowR, glowAlpha;
    if (this.state === 'speaking') {
      glowR = 60 + Math.sin(t * 6) * 18;
      glowAlpha = 0.18;
    } else if (this.state === 'listening') {
      glowR = 48 + Math.sin(t * 2.5) * 10;
      glowAlpha = 0.12;
    } else {
      glowR = 36;
      glowAlpha = 0.06;
    }

    const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
    grd.addColorStop(0, `rgba(196,77,43,${glowAlpha})`);        // terracotta core
    grd.addColorStop(0.5, `rgba(184,134,11,${glowAlpha * 0.5})`); // golden mid
    grd.addColorStop(1, 'rgba(210,140,100,0)');                   // fade out
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fillStyle = grd;
    ctx.fill();

    // Outer ring glow (speaking only)
    if (this.state === 'speaking') {
      const outerR = 155 + Math.sin(t * 3) * 8;
      const outerGrd = ctx.createRadialGradient(cx, cy, outerR - 20, cx, cy, outerR + 20);
      outerGrd.addColorStop(0, 'rgba(196,77,43,0)');
      outerGrd.addColorStop(0.4, 'rgba(196,77,43,0.08)');
      outerGrd.addColorStop(1, 'rgba(184,134,11,0)');
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(196,77,43,0.10)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  destroy() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
  }
}

// Resize canvas to match CSS display size
function resizeOrbCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  // Reset ctx after scale — restore physical dimensions
  canvas.style.width = rect.width + 'px';
  canvas.style.height = rect.height + 'px';
}

window.ParticleOrb = ParticleOrb;
window.resizeOrbCanvas = resizeOrbCanvas;
