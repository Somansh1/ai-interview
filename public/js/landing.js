// landing.js — Landing page micro-interactions
document.addEventListener('DOMContentLoaded', () => {
  // Animate hero elements on load
  const items = document.querySelectorAll('[data-anim]');
  items.forEach((el, i) => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(24px)';
    el.style.transition = `opacity 0.6s ease ${i * 0.12}s, transform 0.6s ease ${i * 0.12}s`;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.style.opacity = '1';
        el.style.transform = 'translateY(0)';
      });
    });
  });

  // Start button interaction
  const btn = document.getElementById('btn-start');
  if (btn) {
    btn.addEventListener('click', () => {
      window.location.href = '/setup.html';
    });
  }

  // Animate floating background blobs
  const blobs = document.querySelectorAll('.bg-blob');
  blobs.forEach((blob, i) => {
    let y = 0;
    let dir = i % 2 === 0 ? 1 : -1;
    const speed = 0.3 + i * 0.1;
    const amplitude = 20 + i * 8;

    const animBlob = () => {
      y += speed * dir * 0.01;
      if (Math.abs(y) > amplitude) dir *= -1;
      blob.style.transform = `translateY(${y}px)`;
      requestAnimationFrame(animBlob);
    };
    animBlob();
  });
});
