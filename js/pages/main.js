/**
 * RailMates - Landing Page Controller (index.html)
 */

import { getSession } from '../auth.js';
import { initNavbar, renderConfigBannerIfNeeded } from '../ui.js';

renderConfigBannerIfNeeded();
initNavbar();

// If a visitor is already signed in, update the navbar actions cleanly.
(async () => {
  const session = await getSession();
  if (!session) return;

  const loginLink = document.getElementById('navLoginLink');
  const ctaLink = document.getElementById('navCtaLink');

  if (loginLink) {
    loginLink.textContent = 'Dashboard';
    loginLink.href = 'dashboard.html';
  }
  if (ctaLink) {
    ctaLink.textContent = 'Open Dashboard';
    ctaLink.href = 'dashboard.html';
  }
})();
