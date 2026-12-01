const loginView = document.querySelector("#login-view");
const signupView = document.querySelector("#signup-view");
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const loginButton = document.querySelector("#login-button");
const loginError = document.querySelector("#login-error");
const signupButton = document.querySelector("#signup-button");
const signupError = document.querySelector("#signup-error");
const loginUsernameInput = document.querySelector("#login-username");
const loginPasswordInput = document.querySelector("#login-password");
const signupUsernameInput = document.querySelector("#signup-username");
const signupEmailInput = document.querySelector("#signup-email");
const signupPasswordInput = document.querySelector("#signup-password");
const usernameStatus = document.querySelector("#username-status");

let supabaseUrl;
let anonKey;
let supabaseClient;
let usernameCheckTimer;

async function loadAuthConfig() {
  const response = await fetch("./config.public.json", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the public Supabase settings.");
  const config = await response.json();
  supabaseUrl = config.SUPABASE_URL?.replace(/\/$/, "");
  anonKey = config.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) throw new Error("Supabase URL or anon key is missing from config.public.json.");
  if (!window.supabase?.createClient) throw new Error("Could not load the Supabase browser client.");
  supabaseClient = window.supabase.createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
  });
  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (session && event !== "SIGNED_OUT") window.location.replace("collection.html");
  });
}

function showMessage(element, text, isError = false) {
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle("error", isError);
}

function showSignupView() {
  loginView.hidden = true;
  signupView.hidden = false;
  showMessage(signupError, "");
  signupUsernameInput.focus();
}

function showSigninView() {
  signupView.hidden = true;
  loginView.hidden = false;
  showMessage(loginError, "");
  loginUsernameInput.focus();
}

async function isUsernameAvailable(username) {
  const { data, error } = await supabaseClient.rpc("is_username_available", { p_username: username });
  if (error) throw error;
  return data === true;
}

async function updateUsernameAvailability() {
  clearTimeout(usernameCheckTimer);
  const username = signupUsernameInput.value.trim();
  showMessage(usernameStatus, "");
  if (!username) return;
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    showMessage(usernameStatus, "Use 3-32 letters, numbers, dots, underscores, or hyphens.", true);
    return;
  }
  showMessage(usernameStatus, "Checking username...");
  usernameCheckTimer = setTimeout(async () => {
    try {
      const available = await isUsernameAvailable(username);
      if (signupUsernameInput.value.trim() !== username) return;
      showMessage(usernameStatus, available ? "Username is available." : "That username is already taken.", !available);
    } catch {
      showMessage(usernameStatus, "Could not check availability. It will be checked when you create the account.", true);
    }
  }, 300);
}

async function submitSignin() {
  const username = loginUsernameInput.value.trim();
  const password = loginPasswordInput.value;
  const response = await fetch(`${supabaseUrl}/functions/v1/username-sign-in`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Username or password is incorrect.");
  const { error } = await supabaseClient.auth.setSession({
    access_token: result.access_token,
    refresh_token: result.refresh_token,
  });
  if (error) throw error;
  window.location.replace("collection.html");
}

async function submitSignup() {
  const username = signupUsernameInput.value.trim();
  const email = signupEmailInput.value.trim();
  const password = signupPasswordInput.value;
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    throw new Error("Username must be 3-32 letters, numbers, dots, underscores, or hyphens.");
  }
  if (password.length < 8) throw new Error("Password must be at least 8 characters.");
  if (!(await isUsernameAvailable(username))) throw new Error("That username is already taken. Please choose another.");

  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: { data: { username } },
  });
  if (error) {
    if (/already registered|already exists|user exists/i.test(error.message)) {
      throw new Error("That email may already be in use. Try signing in or use a different email.");
    }
    throw error;
  }
  if (data.user?.identities?.length === 0) {
    throw new Error("That email may already be in use. Try signing in or use a different email.");
  }
  if (!data.session) throw new Error("Account created, but no session was returned. Check the Supabase email confirmation setting.");
  window.location.replace("collection.html");
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage(loginError, "");
  loginButton.disabled = true;
  loginButton.textContent = "Signing in...";
  try {
    await submitSignin();
  } catch (error) {
    showMessage(loginError, error.message || "Could not sign in.", true);
  } finally {
    loginButton.disabled = false;
    loginButton.innerHTML = 'Sign in <span aria-hidden="true">&rarr;</span>';
  }
});

signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage(signupError, "");
  signupButton.disabled = true;
  signupButton.textContent = "Creating account...";
  try {
    await submitSignup();
  } catch (error) {
    showMessage(signupError, error.message || "Could not create your account.", true);
  } finally {
    signupButton.disabled = false;
    signupButton.innerHTML = 'Create account <span aria-hidden="true">&rarr;</span>';
  }
});

document.querySelector("#open-signup").addEventListener("click", showSignupView);
document.querySelector("#back-to-signin").addEventListener("click", showSigninView);
signupUsernameInput.addEventListener("input", updateUsernameAvailability);

(async function initializeAuthPage() {
  try {
    await loadAuthConfig();
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (data.session) window.location.replace("collection.html");
    else loginView.hidden = false;
  } catch (error) {
    loginView.hidden = false;
    showMessage(loginError, error.message || "Could not connect to Supabase.", true);
  }
})();

window.addEventListener("pageshow", async (event) => {
  if (!event.persisted) return;
  try {
    if (!supabaseClient) await loadAuthConfig();
    const { data, error } = await supabaseClient.auth.getSession();
    if (!error && data.session) window.location.replace("collection.html");
  } catch {
    // Keep the sign-in page available if the browser cannot restore the session.
  }
});
