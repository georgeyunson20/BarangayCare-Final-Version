// Landing page only. Content stays visible without JavaScript or observer support.
(() => {
  if (!document.body.classList.contains('landing-page') ||
      !('IntersectionObserver' in window) ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('bc-revealed');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.08 });
  document.querySelectorAll('.feature-section .section-heading, .feature-card, .how-inner > div:first-child > *, .step').forEach(el => {
    observer.observe(el);
  });
})();
