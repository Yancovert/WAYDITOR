// self-contained dark responsive account portal served at / by both worker and node server
export function renderPortalHtml() {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="dark" />
<title>WAYDITOR Server - Account Portal</title>
<style>
  :root {
    --bg: #16171a;
    --card: #212326;
    --input: #16171a;
    --border: #33353a;
    --text: #f4f4f5;
    --muted: #a1a1aa;
    --accent: #2f6fd6;
    --accent-hover: #2a68d0;
    --danger: #e11d48;
    --ok: #34d399;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    min-height: 100dvh;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.5;
  }
  .wrap {
    max-width: 860px;
    margin: 0 auto;
    padding: max(20px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(28px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 600; letter-spacing: .02em; }
  .dot { width: 9px; height: 9px; border-radius: 999px; background: var(--accent); display: inline-block; }
  .sub { font-size: 12px; color: var(--muted); font-weight: 400; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  h1, h2, h3 { margin: 0; font-size: 15px; font-weight: 600; }
  p { margin: 0; color: var(--muted); font-size: 13px; }
  label {
    display: block;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: .04em;
    color: var(--muted);
    margin-bottom: 5px;
  }
  input, select {
    width: 100%;
    padding: 9px 11px;
    background: var(--input);
    border: 1px solid var(--border);
    border-radius: 8px;
    color: var(--text);
    font-size: 14px;
  }
  input:focus, select:focus { outline: none; border-color: #4c8aec; }
  button {
    cursor: pointer;
    border: 1px solid var(--border);
    background: #27292c;
    color: var(--text);
    border-radius: 8px;
    padding: 8px 13px;
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
  }
  button:hover { background: #31343a; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  button.primary:hover { background: var(--accent-hover); }
  button.danger { color: #fda4af; border-color: rgba(225, 29, 72, .4); }
  button.danger:hover { background: rgba(225, 29, 72, .15); }
  button:disabled { opacity: .5; cursor: not-allowed; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .between { justify-content: space-between; }
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: #27292c;
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .pill.admin { color: #93c5fd; border-color: rgba(76, 138, 236, .45); }
  .pill.off { color: #fda4af; border-color: rgba(225, 29, 72, .45); }
  .msg {
    padding: 10px 12px;
    border-radius: 8px;
    font-size: 13px;
    border: 1px solid var(--border);
    display: none;
  }
  .msg.ok { display: block; background: rgba(16, 185, 129, .1); border-color: rgba(52, 211, 153, .4); color: #a7f3d0; }
  .msg.err { display: block; background: rgba(225, 29, 72, .12); border-color: rgba(251, 113, 133, .45); color: #fecdd3; }
  .list { display: flex; flex-direction: column; gap: 10px; }
  .item {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px;
    background: #1a1c1f;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .narrow { max-width: 440px; width: 100%; margin: 24px auto; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">
      <span class="dot"></span>
      <span>WAYDITOR Server</span>
      <span class="sub" id="hdr-sub">Connecting...</span>
    </div>
    <div class="row" id="hdr-actions"></div>
  </header>

  <div id="banner" class="msg" role="status"></div>
  <main id="app"></main>
</div>

<script>
const app = document.getElementById("app");
const banner = document.getElementById("banner");
const hdrSub = document.getElementById("hdr-sub");
const hdrActions = document.getElementById("hdr-actions");

function notify(text, kind) {
  banner.className = "msg " + (kind === "err" ? "err" : "ok");
  banner.textContent = text;
}
function clearNotice() {
  banner.className = "msg";
  banner.textContent = "";
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, v);
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function renderSetup() {
  hdrSub.textContent = "First-time setup";
  hdrActions.innerHTML = "";
  app.innerHTML = "";
  const form = el("form", {
    class: "card narrow",
    onsubmit: async (e) => {
      e.preventDefault();
      clearNotice();
      const fd = new FormData(form);
      const pw = String(fd.get("password") || "");
      const pw2 = String(fd.get("confirm") || "");
      if (pw !== pw2) return notify("Passwords do not match.", "err");
      try {
        const res = await api("/api/auth/setup", {
          method: "POST",
          body: JSON.stringify({
            username: fd.get("username"),
            displayName: fd.get("displayName"),
            password: pw
          })
        });
        const adopted = res.adopted || {};
        notify("Admin account ready." + (adopted.scripts ? (" Adopted " + adopted.scripts + " existing script(s).") : ""), "ok");
        await boot();
      } catch (err) {
        notify(err.message, "err");
      }
    }
  }, [
    el("h1", {}, "Create Admin Account"),
    el("p", {}, "Set up the primary administrator account for this server. Any pre-existing scripts will be linked to it."),
    el("div", {}, [el("label", { for: "su-user" }, "Username"), el("input", { id: "su-user", name: "username", required: "", autocomplete: "username" })]),
    el("div", {}, [el("label", { for: "su-name" }, "Display Name"), el("input", { id: "su-name", name: "displayName" })]),
    el("div", {}, [el("label", { for: "su-pw" }, "Password (8+ chars)"), el("input", { id: "su-pw", name: "password", type: "password", minlength: "8", required: "", autocomplete: "new-password" })]),
    el("div", {}, [el("label", { for: "su-pw2" }, "Confirm Password"), el("input", { id: "su-pw2", name: "confirm", type: "password", minlength: "8", required: "", autocomplete: "new-password" })]),
    el("div", { class: "row", style: "justify-content:flex-end" }, [el("button", { type: "submit", class: "primary" }, "Initialize Server")])
  ]);
  app.appendChild(form);
}

function renderLogin() {
  hdrSub.textContent = "Sign in";
  hdrActions.innerHTML = "";
  app.innerHTML = "";
  const form = el("form", {
    class: "card narrow",
    onsubmit: async (e) => {
      e.preventDefault();
      clearNotice();
      const fd = new FormData(form);
      try {
        await api("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({
            username: fd.get("username"),
            password: fd.get("password"),
            label: "Web Portal"
          })
        });
        await boot();
      } catch (err) {
        notify(err.message, "err");
      }
    }
  }, [
    el("h1", {}, "Sign In"),
    el("p", {}, "Manage your WAYDITOR account or administer server users. Accounts are created by an administrator."),
    el("div", {}, [el("label", { for: "li-user" }, "Username"), el("input", { id: "li-user", name: "username", required: "", autocomplete: "username" })]),
    el("div", {}, [el("label", { for: "li-pw" }, "Password"), el("input", { id: "li-pw", name: "password", type: "password", required: "", autocomplete: "current-password" })]),
    el("div", { class: "row", style: "justify-content:flex-end" }, [el("button", { type: "submit", class: "primary" }, "Sign In")])
  ]);
  app.appendChild(form);
}

async function renderPortal(me) {
  const user = me.user;
  const stats = me.stats || {};
  hdrSub.textContent = user.username + " (" + user.role + ")";
  hdrActions.innerHTML = "";
  hdrActions.appendChild(el("button", {
    type: "button",
    onclick: async () => {
      await api("/api/auth/logout", { method: "POST" }).catch(() => {});
      clearNotice();
      await boot();
    }
  }, "Sign Out"));

  app.innerHTML = "";

  const serverUrl = location.origin;
  app.appendChild(el("section", { class: "card" }, [
    el("div", { class: "row between" }, [
      el("h2", {}, "Connect App"),
      el("span", { class: "pill " + (user.role === "admin" ? "admin" : "") }, user.role === "admin" ? "Admin" : "User")
    ]),
    el("p", {}, "Open WAYDITOR on desktop or Android, switch to Server Mode, and enter this URL with your username and password."),
    el("div", { class: "row between item" }, [
      el("span", { class: "mono" }, serverUrl),
      el("button", {
        type: "button",
        onclick: async () => {
          await navigator.clipboard?.writeText(serverUrl);
          notify("Copied server URL.", "ok");
        }
      }, "Copy URL")
    ]),
    el("div", { class: "row" }, [
      el("span", { class: "pill" }, "Scripts: " + (stats.scripts ?? 0)),
      el("span", { class: "pill" }, "Shelves: " + (stats.shelves ?? 0)),
      el("span", { class: "pill" }, "Snapshots: " + (stats.versions ?? 0))
    ])
  ]));

  const pwForm = el("form", {
    class: "card",
    onsubmit: async (e) => {
      e.preventDefault();
      clearNotice();
      const fd = new FormData(pwForm);
      const npw = String(fd.get("newPassword") || "");
      if (npw !== String(fd.get("confirmPassword") || "")) return notify("New passwords do not match.", "err");
      try {
        await api("/api/auth/password", {
          method: "POST",
          body: JSON.stringify({ currentPassword: fd.get("currentPassword"), newPassword: npw })
        });
        pwForm.reset();
        notify("Password updated.", "ok");
      } catch (err) {
        notify(err.message, "err");
      }
    }
  }, [
    el("h2", {}, "Change Password"),
    el("div", { class: "grid" }, [
      el("div", {}, [el("label", { for: "cp-cur" }, "Current Password"), el("input", { id: "cp-cur", name: "currentPassword", type: "password", required: "" })]),
      el("div", {}, [el("label", { for: "cp-new" }, "New Password (8+ chars)"), el("input", { id: "cp-new", name: "newPassword", type: "password", minlength: "8", required: "" })]),
      el("div", {}, [el("label", { for: "cp-cfm" }, "Confirm New Password"), el("input", { id: "cp-cfm", name: "confirmPassword", type: "password", minlength: "8", required: "" })])
    ]),
    el("div", { class: "row", style: "justify-content:flex-end" }, [el("button", { type: "submit", class: "primary" }, "Update Password")])
  ]);
  app.appendChild(pwForm);

  const sessData = await api("/api/auth/sessions").catch(() => ({ sessions: [] }));
  const sessList = el("div", { class: "list" });
  for (const s of sessData.sessions || []) {
    sessList.appendChild(el("div", { class: "item" }, [
      el("div", {}, [
        el("div", { class: "row" }, [
          el("strong", {}, s.label || "Client"),
          s.current ? el("span", { class: "pill admin" }, "This browser") : null
        ]),
        el("div", { class: "sub mono" }, "Created " + new Date(s.createdAt).toLocaleString())
      ]),
      el("button", {
        type: "button",
        class: "danger",
        onclick: async () => {
          clearNotice();
          await api("/api/auth/sessions/" + encodeURIComponent(s.id), { method: "DELETE" });
          await boot();
        }
      }, s.current ? "Sign out" : "Revoke")
    ]));
  }
  app.appendChild(el("section", { class: "card" }, [
    el("h2", {}, "Active Sessions"),
    sessList.childNodes.length ? sessList : el("p", {}, "No active sessions.")
  ]));

  if (user.role === "admin") {
    const usersResp = await api("/api/admin/users").catch(() => ({ users: [] }));
    const createForm = el("form", {
      class: "grid",
      onsubmit: async (e) => {
        e.preventDefault();
        clearNotice();
        const fd = new FormData(createForm);
        try {
          await api("/api/admin/users", {
            method: "POST",
            body: JSON.stringify({
              username: fd.get("username"),
              displayName: fd.get("displayName"),
              password: fd.get("password"),
              role: fd.get("role")
            })
          });
          notify("User created.", "ok");
          await boot();
        } catch (err) {
          notify(err.message, "err");
        }
      }
    }, [
      el("div", {}, [el("label", { for: "nu-u" }, "Username"), el("input", { id: "nu-u", name: "username", required: "" })]),
      el("div", {}, [el("label", { for: "nu-d" }, "Display Name"), el("input", { id: "nu-d", name: "displayName" })]),
      el("div", {}, [el("label", { for: "nu-p" }, "Initial Password"), el("input", { id: "nu-p", name: "password", type: "password", minlength: "8", required: "" })]),
      el("div", {}, [
        el("label", { for: "nu-r" }, "Role"),
        el("select", { id: "nu-r", name: "role" }, [
          el("option", { value: "user" }, "User"),
          el("option", { value: "admin" }, "Admin")
        ])
      ]),
      el("div", { class: "row", style: "align-items:flex-end" }, [el("button", { type: "submit", class: "primary" }, "Create User")])
    ]);

    const userList = el("div", { class: "list" });
    for (const u of usersResp.users || []) {
      const isSelf = u.id === user.id;
      const resetWrap = el("form", {
        class: "row",
        style: "display:none;margin-top:8px",
        onsubmit: async (e) => {
          e.preventDefault();
          const npw = String(new FormData(resetWrap).get("pw") || "");
          clearNotice();
          try {
            await api("/api/admin/users/" + encodeURIComponent(u.id), {
              method: "PATCH",
              body: JSON.stringify({ password: npw })
            });
            resetWrap.reset();
            resetWrap.style.display = "none";
            notify("Password reset for @" + u.username + ".", "ok");
          } catch (err) {
            notify(err.message, "err");
          }
        }
      }, [
        el("input", { name: "pw", type: "password", minlength: "8", required: "", style: "max-width:200px", "aria-label": "New password for " + u.username }),
        el("button", { type: "submit", class: "primary" }, "Save Password"),
        el("button", { type: "button", onclick: () => { resetWrap.style.display = "none"; } }, "Cancel")
      ]);
      const delBtn = el("button", {
        type: "button",
        class: "danger",
        onclick: async () => {
          if (delBtn.dataset.armed !== "1") {
            delBtn.dataset.armed = "1";
            delBtn.textContent = "Confirm Delete";
            return;
          }
          clearNotice();
          try {
            await api("/api/admin/users/" + encodeURIComponent(u.id), { method: "DELETE" });
            notify("Deleted @" + u.username + ".", "ok");
            await boot();
          } catch (err) {
            notify(err.message, "err");
          }
        }
      }, "Delete");
      userList.appendChild(el("div", { class: "card", style: "background:#1a1c1f;padding:12px;gap:8px" }, [
        el("div", { class: "row between" }, [
          el("div", {}, [
            el("div", { class: "row" }, [
              el("strong", {}, u.displayName || u.username),
              el("span", { class: "sub mono" }, "@" + u.username),
              el("span", { class: "pill " + (u.role === "admin" ? "admin" : "") }, u.role),
              u.disabled ? el("span", { class: "pill off" }, "Disabled") : null
            ]),
            el("div", { class: "sub" }, (u.scriptCount ?? 0) + " scripts, " + (u.shelfCount ?? 0) + " shelves")
          ]),
          el("div", { class: "row" }, [
            el("button", {
              type: "button",
              onclick: () => { resetWrap.style.display = resetWrap.style.display === "none" ? "flex" : "none"; }
            }, "Reset Password"),
            isSelf ? null : el("button", {
              type: "button",
              onclick: async () => {
                clearNotice();
                try {
                  await api("/api/admin/users/" + encodeURIComponent(u.id), {
                    method: "PATCH",
                    body: JSON.stringify({ disabled: !u.disabled })
                  });
                  await boot();
                } catch (err) {
                  notify(err.message, "err");
                }
              }
            }, u.disabled ? "Enable" : "Disable"),
            isSelf ? null : el("button", {
              type: "button",
              onclick: async () => {
                clearNotice();
                try {
                  await api("/api/admin/users/" + encodeURIComponent(u.id), {
                    method: "PATCH",
                    body: JSON.stringify({ role: u.role === "admin" ? "user" : "admin" })
                  });
                  await boot();
                } catch (err) {
                  notify(err.message, "err");
                }
              }
            }, u.role === "admin" ? "Make User" : "Make Admin"),
            isSelf ? null : delBtn
          ])
        ]),
        resetWrap
      ]));
    }

    app.appendChild(el("section", { class: "card" }, [
      el("h2", {}, "User Management (Admin)"),
      el("p", {}, "Create or manage server user accounts. Each user gets isolated server scripts and shelves."),
      createForm,
      userList
    ]));
  }
}

async function boot() {
  try {
    const health = await api("/api/health");
    if (health.setupRequired) {
      renderSetup();
      return;
    }
    try {
      const me = await api("/api/auth/me");
      await renderPortal(me);
    } catch {
      renderLogin();
    }
  } catch (err) {
    hdrSub.textContent = "Error";
    notify(err.message || "Failed to contact server.", "err");
  }
}

void boot();
</script>
</body>
</html>`;
}
