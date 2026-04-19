// landing.js — Landing page micro-interactions
// Editorial style: subtle stagger reveals, no floating blobs
document.addEventListener('DOMContentLoaded', () => {
  // Animate hero elements on load — staggered fade-in with slight rise
  const items = document.querySelectorAll('[data-anim]');
  items.forEach((el, i) => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(16px)';
    el.style.transition = `opacity 0.7s cubic-bezier(0.22, 1, 0.36, 1) ${i * 0.1 + 0.15}s, transform 0.7s cubic-bezier(0.22, 1, 0.36, 1) ${i * 0.1 + 0.15}s`;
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

  // Feature cards — intersection observer reveal on scroll
  const cards = document.querySelectorAll('.feature-card');
  if (cards.length && 'IntersectionObserver' in window) {
    cards.forEach(card => {
      card.style.opacity = '0';
      card.style.transform = 'translateY(20px)';
    });

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry, idx) => {
        if (entry.isIntersecting) {
          const card = entry.target;
          const delay = Array.from(cards).indexOf(card) * 0.08;
          card.style.transition = `opacity 0.6s cubic-bezier(0.22, 1, 0.36, 1) ${delay}s, transform 0.6s cubic-bezier(0.22, 1, 0.36, 1) ${delay}s`;
          card.style.opacity = '1';
          card.style.transform = 'translateY(0)';
          observer.unobserve(card);
        }
      });
    }, { threshold: 0.15 });

    cards.forEach(card => observer.observe(card));
  }
});
