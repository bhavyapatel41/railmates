/**
 * RailMates - Login Page Controller (login.html)
 */

import { isSupabaseConfigured } from '../config.js';
import { redirectIfAuthenticated, signInUser } from '../auth.js';
import {
  clearFormErrors,
  getSafeRedirectUrl,
  renderConfigBannerIfNeeded,
  setButtonLoading,
  setFieldError,
  showMessage,
} from '../ui.js';
import { validateLoginForm } from '../validation.js';

const form = document.getElementById('loginForm');
const emailInput = document.getElementById('email');
const passwordInput = document.getElementById('password');
const togglePassword = document.getElementById('togglePassword');
const submitBtn = document.getElementById('loginBtn');
const setupNotice = document.getElementById('setupNotice');

renderConfigBannerIfNeeded();

const params = new URLSearchParams(window.location.search);
const nextUrl = getSafeRedirectUrl(params.get('next'), 'dashboard.html');

if (!isSupabaseConfigured()) {
  setupNotice.hidden = false;
} else {
  redirectIfAuthenticated(nextUrl);
}

// Pre-fill email after signup redirect
const emailParam = params.get('email');
if (emailParam) {
  emailInput.value = emailParam.trim();
}

// Friendly status notices
if (params.get('registered') === '1') {
  showMessage('statusNotice', 'success', 'Account created successfully! Please log in with your email and password.');
} else if (params.get('logged_out') === '1') {
  showMessage('statusNotice', 'success', 'You have been logged out safely.');
}

// Show / hide password toggle
togglePassword.addEventListener('change', () => {
  passwordInput.type = togglePassword.checked ? 'text' : 'password';
});

[emailInput, passwordInput].forEach((input) => {
  input.addEventListener('input', () => setFieldError(input.id, ''));
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors(form);
  showMessage('formMessage', '', '');

  const values = {
    email: emailInput.value.trim(),
    password: passwordInput.value,
  };

  const errors = validateLoginForm(values);
  if (Object.keys(errors).length > 0) {
    Object.entries(errors).forEach(([fieldId, msg]) => setFieldError(fieldId, msg));
    document.getElementById(Object.keys(errors)[0])?.focus();
    return;
  }

  if (!isSupabaseConfigured()) {
    showMessage(
      'formMessage',
      'error',
      'Supabase is not connected yet. Add your Project URL and anon key in js/config.js first.'
    );
    return;
  }

  setButtonLoading(submitBtn, true, 'Logging in…');
  try {
    await signInUser(values);
    window.location.href = nextUrl;
  } catch (err) {
    showMessage('formMessage', 'error', err.message || 'Invalid email or password.');
  } finally {
    setButtonLoading(submitBtn, false);
  }
});
