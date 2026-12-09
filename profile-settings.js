(() => {
  const profileRoot = document.querySelector("#profile-menu");
  if (!profileRoot) return;

  profileRoot.innerHTML = `
    <button id="profile-menu-toggle" class="profile-icon-button" type="button" aria-label="Open profile menu" aria-haspopup="menu" aria-expanded="false">
      <svg class="profile-default-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 21a7.5 7.5 0 0 1 15 0z" />
      </svg>
      <img id="profile-menu-avatar" class="profile-avatar" alt="" hidden />
    </button>
    <div id="profile-menu-dropdown" class="profile-menu-dropdown" role="menu" aria-label="Profile options" hidden>
      <div class="profile-menu-identity"><span id="profile-menu-username"></span></div>
      <button id="profile-open-settings" type="button" role="menuitem">Settings</button>
      <button id="profile-sign-out" type="button" role="menuitem">Sign out</button>
        <p id="profile-menu-message" class="profile-menu-message" role="status" hidden></p>
    </div>
    <dialog id="profile-settings-dialog" class="import-dialog profile-settings-dialog" aria-labelledby="profile-settings-title">
      <form id="profile-settings-form">
        <p class="eyebrow">Your account</p>
        <h2 id="profile-settings-title">Profile settings</h2>
        <p class="intro">Update your username, email, password, or picture.</p>
        <div class="profile-picture-editor">
          <div class="profile-picture-preview">
            <svg class="profile-default-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="12" cy="8" r="4" />
              <path d="M4.5 21a7.5 7.5 0 0 1 15 0z" />
            </svg>
            <img id="profile-settings-avatar" alt="Profile picture preview" hidden />
          </div>
          <label for="profile-picture-file">Profile picture</label>
          <input id="profile-picture-file" type="file" accept="image/png,image/jpeg,image/webp" />
          <p class="profile-help">PNG, JPEG, or WebP; up to 5 MB. Your picture is private to your account.</p>
        </div>
        <label for="profile-settings-username">Username</label>
        <input id="profile-settings-username" name="username" minlength="3" maxlength="32" pattern="[A-Za-z0-9_.-]{3,32}" autocomplete="username" required />
        <label for="profile-settings-email">Email</label>
        <input id="profile-settings-email" name="email" type="email" autocomplete="email" required />
        <div class="profile-password-fields">
          <p class="profile-password-heading">Change password <span>(leave blank to keep it)</span></p>
          <label for="profile-settings-password">New password</label>
          <input id="profile-settings-password" name="new-password" type="password" autocomplete="new-password" minlength="8" />
          <label for="profile-settings-password-confirm">Confirm new password</label>
          <input id="profile-settings-password-confirm" name="new-password-confirm" type="password" autocomplete="new-password" minlength="8" />
        </div>
        <p id="profile-settings-message" class="message" role="status" aria-live="polite" hidden></p>
        <div class="dialog-actions">
          <button id="profile-settings-cancel" class="button-secondary" type="button">Cancel</button>
          <button id="profile-settings-save" class="button-primary" type="submit">Save changes</button>
        </div>
      </form>
    </dialog>`;

  const menuToggle = profileRoot.querySelector("#profile-menu-toggle");
  const menuDropdown = profileRoot.querySelector("#profile-menu-dropdown");
  const menuAvatar = profileRoot.querySelector("#profile-menu-avatar");
  const menuUsername = profileRoot.querySelector("#profile-menu-username");
  const settingsDialog = profileRoot.querySelector("#profile-settings-dialog");
  const settingsForm = profileRoot.querySelector("#profile-settings-form");
  const settingsUsername = profileRoot.querySelector("#profile-settings-username");
  const settingsEmail = profileRoot.querySelector("#profile-settings-email");
  const settingsPassword = profileRoot.querySelector("#profile-settings-password");
  const settingsPasswordConfirm = profileRoot.querySelector("#profile-settings-password-confirm");
  const settingsFile = profileRoot.querySelector("#profile-picture-file");
  const settingsAvatar = profileRoot.querySelector("#profile-settings-avatar");
  const settingsMessage = profileRoot.querySelector("#profile-settings-message");
  const saveButton = profileRoot.querySelector("#profile-settings-save");
  const signOutButton = profileRoot.querySelector("#profile-sign-out");
  const menuMessage = profileRoot.querySelector("#profile-menu-message");

  let client = window.gameShelfSupabase || null;
  let session = null;
  let profile = null;
  let selectedAvatar = null;
  let previewUrl = null;
  let initializedClient = null;

  function showMessage(element, message, isError = false) {
    element.textContent = message;
    element.hidden = !message;
    element.classList.toggle("error", isError);
  }

  function closeMenu() {
    menuDropdown.hidden = true;
    menuToggle.setAttribute("aria-expanded", "false");
  }

  async function setAvatar(path) {
    menuAvatar.hidden = true;
    settingsAvatar.hidden = true;
    profileRoot.querySelectorAll(".profile-default-icon").forEach((icon) => { icon.hidden = false; });
    if (!path || !client) return;
    const { data, error } = await client.storage.from("profile-pictures").createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) return;
    menuAvatar.src = data.signedUrl;
    settingsAvatar.src = data.signedUrl;
    menuAvatar.hidden = false;
    settingsAvatar.hidden = false;
    profileRoot.querySelectorAll(".profile-default-icon").forEach((icon) => { icon.hidden = true; });
  }

  async function loadProfile() {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    session = sessionData.session;
    if (!session) return;

    const { data, error } = await client
      .from("user")
      .select("user_id,auth_user_id,username,email,avatar_path")
      .eq("auth_user_id", session.user.id)
      .single();
    if (error) throw error;
    profile = data;
    menuUsername.textContent = profile.username;
    menuToggle.setAttribute("aria-label", `Open profile menu for ${profile.username}`);
    await setAvatar(profile.avatar_path);
  }

  menuToggle.addEventListener("click", () => {
    const open = menuDropdown.hidden;
    menuDropdown.hidden = !open;
    menuToggle.setAttribute("aria-expanded", String(open));
    if (open) profileRoot.querySelector("#profile-open-settings").focus();
  });

  profileRoot.querySelector("#profile-open-settings").addEventListener("click", () => {
    closeMenu();
    if (!profile) return;
    settingsUsername.value = profile.username || "";
    settingsEmail.value = profile.email || session?.user?.email || "";
    settingsPassword.value = "";
    settingsPasswordConfirm.value = "";
    settingsFile.value = "";
    selectedAvatar = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    showMessage(settingsMessage, "");
    void setAvatar(profile.avatar_path);
    settingsDialog.showModal();
  });

  profileRoot.querySelector("#profile-settings-cancel").addEventListener("click", () => settingsDialog.close());
  settingsDialog.addEventListener("close", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    selectedAvatar = null;
    if (profile) void setAvatar(profile.avatar_path);
  });
  settingsFile.addEventListener("change", () => {
    const file = settingsFile.files?.[0] || null;
    if (!file) {
      selectedAvatar = null;
      return;
    }
    if (!new Set(["image/png", "image/jpeg", "image/webp"]).has(file.type) || file.size > 5 * 1024 * 1024) {
      settingsFile.value = "";
      selectedAvatar = null;
      showMessage(settingsMessage, "Choose a PNG, JPEG, or WebP image that is no larger than 5 MB.", true);
      return;
    }
    selectedAvatar = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    settingsAvatar.src = previewUrl;
    settingsAvatar.hidden = false;
    profileRoot.querySelectorAll(".profile-default-icon").forEach((icon) => { icon.hidden = true; });
    menuAvatar.src = previewUrl;
    menuAvatar.hidden = false;
  });

  settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!client || !session || !profile) return;
    const username = settingsUsername.value.trim();
    const email = settingsEmail.value.trim();
    const password = settingsPassword.value;
    const passwordConfirm = settingsPasswordConfirm.value;
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
      showMessage(settingsMessage, "Username must be 3-32 letters, numbers, dots, underscores, or hyphens.", true);
      return;
    }
    if (password && password.length < 8) {
      showMessage(settingsMessage, "Password must be at least 8 characters.", true);
      return;
    }
    if (password !== passwordConfirm) {
      showMessage(settingsMessage, "The new passwords do not match.", true);
      return;
    }

    saveButton.disabled = true;
    saveButton.textContent = "Saving...";
    showMessage(settingsMessage, "");
    let emailNeedsConfirmation = false;
    try {
      if (username.toLocaleLowerCase() !== profile.username.toLocaleLowerCase()) {
        const { data: available, error: availabilityError } = await client.rpc("is_username_available", { p_username: username });
        if (availabilityError) throw availabilityError;
        if (!available) throw new Error("That username is already taken. Choose another.");
        const { error } = await client.from("user").update({ username }).eq("user_id", profile.user_id);
        if (error) throw error;
      } else if (username !== profile.username) {
        const { error } = await client.from("user").update({ username }).eq("user_id", profile.user_id);
        if (error) throw error;
      }

      if (selectedAvatar) {
        const path = `${session.user.id}/avatar`;
        const { error: uploadError } = await client.storage.from("profile-pictures").upload(path, selectedAvatar, {
          upsert: true,
          contentType: selectedAvatar.type,
          cacheControl: "3600",
        });
        if (uploadError) throw uploadError;
        const { error: avatarError } = await client.from("user").update({ avatar_path: path }).eq("user_id", profile.user_id);
        if (avatarError) throw avatarError;
      }

      if (email.toLocaleLowerCase() !== String(session.user.email || "").toLocaleLowerCase()) {
        const { data, error } = await client.auth.updateUser({ email });
        if (error) throw error;
        emailNeedsConfirmation = String(data.user?.email || "").toLocaleLowerCase() !== email.toLocaleLowerCase();
      }

      if (password) {
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
      }

      await loadProfile();
      settingsPassword.value = "";
      settingsPasswordConfirm.value = "";
      selectedAvatar = null;
      await setAvatar(profile.avatar_path);
      showMessage(
        settingsMessage,
        emailNeedsConfirmation
          ? "Other profile changes are saved. Check your email to confirm the address change."
          : "Profile settings saved.",
      );
    } catch (error) {
      await loadProfile().catch(() => {});
      await setAvatar(profile?.avatar_path);
      showMessage(settingsMessage, error.message || "Could not save profile settings.", true);
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = "Save changes";
    }
  });

  signOutButton.addEventListener("click", async () => {
    signOutButton.disabled = true;
    signOutButton.textContent = "Signing out...";
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      window.location.replace("index.html");
    } catch (error) {
      signOutButton.disabled = false;
      signOutButton.textContent = "Sign out";
      showMessage(menuMessage, error.message || "Could not sign out.", true);
      menuDropdown.hidden = false;
      menuToggle.setAttribute("aria-expanded", "true");
    }
  });

  document.addEventListener("click", (event) => {
    if (!profileRoot.contains(event.target)) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menuDropdown.hidden) {
      closeMenu();
      menuToggle.focus();
    }
  });

  async function initializeProfileMenu(readyClient) {
    if (initializedClient === readyClient || (client && client !== readyClient)) return;
    initializedClient = readyClient;
    client = readyClient;
    try {
      await loadProfile();
    } catch (error) {
      console.error("Could not load profile menu:", error.message || error);
      menuToggle.title = "Profile settings could not load";
    }
  }

  window.addEventListener("gameshelf:supabase-ready", (event) => {
    void initializeProfileMenu(event.detail);
  });
  if (window.gameShelfSupabase) void initializeProfileMenu(window.gameShelfSupabase);
})();
