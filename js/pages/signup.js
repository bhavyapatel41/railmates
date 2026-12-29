/**
 * RailMates - Signup Page Controller (signup.html)
 */

import { isSupabaseConfigured } from '../config.js';
import { redirectIfAuthenticated, signUpUser, signOutUser } from '../auth.js';
import {
  clearFormErrors,
  renderConfigBannerIfNeeded,
  setButtonLoading,
  setFieldError,
  showMessage,
} from '../ui.js';
import { checkPasswordRules, validateSignupForm } from '../validation.js';

const form = document.getElementById('signupForm');
const fullNameInput = document.getElementById('fullName');
const emailInput = document.getElementById('email');
const passwordInput = document.getElementById('password');
const confirmInput = document.getElementById('confirmPassword');
const togglePassword = document.getElementById('togglePassword');
const submitBtn = document.getElementById('signupBtn');
const setupNotice = document.getElementById('setupNotice');

const ruleLength = document.getElementById('ruleLength');
const ruleLetter = document.getElementById('ruleLetter');
const ruleNumber = document.getElementById('ruleNumber');

renderConfigBannerIfNeeded();

if (!isSupabaseConfigured()) {
  setupNotice.hidden = false;
} else {
  redirectIfAuthenticated('dashboard.html');
}

// Pre-fill email if forwarded from the landing page quick signup form
const params = new URLSearchParams(window.location.search);
const prefillEmail = params.get('email');
if (prefillEmail) {
  emailInput.value = prefillEmail.trim();
}

// Live password requirement indicators
passwordInput.addEventListener('input', () => {
  const rules = checkPasswordRules(passwordInput.value);
  ruleLength.classList.toggle('ok', rules.minLength);
  ruleLetter.classList.toggle('ok', rules.hasLetter);
  ruleNumber.classList.toggle('ok', rules.hasNumber);
});

// Show / hide password toggle
togglePassword.addEventListener('change', () => {
  const type = togglePassword.checked ? 'text' : 'password';
  passwordInput.type = type;
  confirmInput.type = type;
});

// Clear field errors while typing
[fullNameInput, emailInput, passwordInput, confirmInput].forEach((input) => {
  input.addEventListener('input', () => {
    setFieldError(input.id, '');
  });
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors(form);
  showMessage('formMessage', '', '');

  const values = {
    fullName: fullNameInput.value.trim(),
    email: emailInput.value.trim(),
    password: passwordInput.value,
    confirmPassword: confirmInput.value,
  };

  const errors = validateSignupForm(values);
  if (Object.keys(errors).length > 0) {
    Object.entries(errors).forEach(([fieldId, msg]) => setFieldError(fieldId, msg));
    const firstField = Object.keys(errors)[0];
    document.getElementById(firstField)?.focus();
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

  setButtonLoading(submitBtn, true, 'Creating account…');
  try {
    const result = await signUpUser({
      fullName: values.fullName,
      email: values.email,
      password: values.password,
    });

    if (result.needsEmailVerification) {
      showMessage(
        'formMessage',
        'success',
        'Account created! Please check your email inbox to confirm your address, then log in.'
      );
      form.reset();
      passwordInput.type = 'password';
      confirmInput.type = 'password';
      ruleLength.classList.remove('ok');
      ruleLetter.classList.remove('ok');
      ruleNumber.classList.remove('ok');
      return;
    }

    // Ensure user explicitly logs in on login.html as requested in the flow
    if (result.session) {
      await signOutUser();
    }

    window.location.href = `login.html?registered=1&email=${encodeURIComponent(values.email)}`;
  } catch (err) {
    showMessage('formMessage', 'error', err.message || 'Could not create account. Please try again.');
  } finally {
    setButtonLoading(submitBtn, false);
  }
});
