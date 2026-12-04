(() => {
  const panel = document.querySelector('.auth-celebration-panel');
  if (!panel) return;
  const messages = [
    ['Make every celebration memorable.', 'Bring your ideas together with packages, services, and party essentials in one place.'],
    ['Discover your perfect party package.', 'Explore the details and choose a starting point that fits your celebration.'],
    ['Book services with confidence.', 'Review your schedule and service selections before continuing to payment.'],
    ['Rent essentials for your event.', 'Choose the items you need and keep your rental and return details together.'],
    ['Shop everything for your celebration.', 'Find party essentials and arrange pickup or delivery for your order.']
  ];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const button = document.getElementById('auth-promo-pause');
  let index = 0, timer = null, paused = false, visible = false;
  const stop = () => { clearInterval(timer); timer = null; };
  const sync = () => {
    stop();
    if (document.hidden || motion.matches || paused || !visible) return;
    timer = setInterval(() => {
      index = (index + 1) % messages.length;
      document.getElementById('auth-promo-title').textContent = messages[index][0];
      document.getElementById('auth-promo-copy').textContent = messages[index][1];
      panel.querySelector('.auth-promo-message').animate?.(
        [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 400, easing: 'ease-out' });
    }, 4500);
  };
  button.addEventListener('click', () => {
    paused = !paused;
    button.setAttribute('aria-label', paused ? 'Resume promotional messages' : 'Pause promotional messages');
    button.textContent = paused ? 'Resume promotional messages' : 'Pause promotional messages';
    button.setAttribute('aria-pressed', String(paused));
    sync();
  });
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', sync);

  const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; sync(); });
  observer.observe(panel);
})();
