const SESSION_KEY = "barangayCareSession";
const API_URL = "api";

async function api(action, body) {
  const res = await fetch(`${API_URL}?action=${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body || {}) });
  const json = await res.json().catch(() => ({ error: "The server did not answer correctly. Is the BarangayCare server running (start.bat)? Open this site at http://localhost:3000." }));
  if (!res.ok) throw new Error(json.error || "Request failed");
  return json;
}
function setMessage(element, message, isError = false) {
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error", isError);
}
function startSession(user) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
  window.location.href = user.role === "admin" ? "admin.html" : user.role === "bhw" ? "bhw.html" : "resident.html";
}
document.addEventListener("DOMContentLoaded", () => {
  // Inline validation for the three authentication forms only.
  for (const form of document.querySelectorAll('#loginForm, #registerForm, #quickForm')) {
    const fields = [...form.querySelectorAll('input[required]')];
    const errors = new Map();
    const names = {username:'username', password:'password', fullName:'full name', quickName:'full name', newUsername:'username', newPassword:'password', confirmRegistration:'password'};
    function validate(field) {
      let message = '';
      if (!field.value || (field.type !== 'password' && !field.value.trim())) {
        message = field.id === 'confirmRegistration' ? 'Please confirm your password.' : `Please enter your ${names[field.id] || 'information'}.`;
      } else if (field.minLength > 0 && field.value.length < field.minLength) {
        message = `Please enter at least ${field.minLength} characters.`;
      } else if (!field.validity.valid) {
        message = field.validationMessage;
      } else if (field.id === 'confirmRegistration' && field.value !== form.elements.password.value) {
        message = 'Passwords do not match.';
      }
      const error = errors.get(field);
      error.textContent = message;
      error.hidden = !message;
      if (message) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
      return !message;
    }
    for (const field of fields) {
      const error = document.createElement('span');
      error.className = 'bc-field-error';
      error.id = `${field.id}-inline-error`;
      error.hidden = true;
      error.setAttribute('aria-live', 'polite');
      (field.closest('.password-wrap') || field).after(error);
      field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), error.id].filter(Boolean).join(' '));
      errors.set(field, error);
      field.addEventListener('input', () => {
        if (!error.hidden) validate(field);
        const confirmation = fields.find(f => f.id === 'confirmRegistration');
        if (field.name === 'password' && confirmation && !errors.get(confirmation).hidden) validate(confirmation);
      });
    }
    form.addEventListener('submit', event => {
      const invalid = fields.filter(field => !validate(field));
      if (invalid.length) {
        event.preventDefault();
        event.stopImmediatePropagation();
        invalid[0].focus();
      }
    }, true);
    form.noValidate = true;
  }

  document.querySelectorAll("[data-toggle-password]").forEach(button => {
    button.addEventListener("click", () => {
      const input = document.getElementById(button.dataset.togglePassword);
      input.type = input.type === "password" ? "text" : "password";
      button.textContent = input.type === "password" ? "Show" : "Hide";
    });
  });

  const loginForm = document.getElementById("loginForm");
  if (loginForm) loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const res = await api("login", { username: loginForm.username.value.trim(), password: loginForm.password.value });
      startSession(res.user);
    } catch (err) { setMessage(document.getElementById("loginMessage"), err.message, true); }
  });

  const quickForm=document.getElementById('quickForm');
  if(quickForm) quickForm.addEventListener('submit',async e=>{
    e.preventDefault();const button=quickForm.querySelector('button');if(button.disabled)return;button.disabled=true;
    try{const result=await api('quick-signup',{fullName:quickForm.fullName.value.trim()});startSession(result.user);}
    catch(err){setMessage(document.getElementById('quickMessage'),err.message,true);button.disabled=false;}
  });
  const registerForm = document.getElementById("registerForm");
  if (registerForm) registerForm.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const res = await api("register", { username: registerForm.username.value.trim(), password: registerForm.password.value, fullName: registerForm.fullName.value.trim() });
      startSession(res.user);
    } catch (err) { setMessage(document.getElementById("registerMessage"), err.message, true); }
  });
});
