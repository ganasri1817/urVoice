const app = document.querySelector("#app");
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[c],
  );
const money = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
let state = { user: null, page: "dashboard", data: {} };

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Something went wrong");
  return body;
}
function toast(message) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}
function initials(name) {
  return String(name || "U")
    .split(" ")
    .map((x) => x[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
function brand() {
  return `<div class="brand"><span class="brand-wave"><i></i><i></i><i></i><i></i><i></i></span>urVoice</div><div class="tagline">Your Business,<br>Just a Voice Away</div>`;
}
function nav() {
  const items = [
    ["dashboard", "▦", "Dashboard"],
    ["voice", "◉", "Voice Assistant"],
    ["customers", "♟", "Customers"],
    ["inventory", "◆", "Inventory"],
    ["sales", "▥", "Sales & Reports"],
  ];
  return items
    .map(
      ([id, icon, label]) =>
        `<a class="${state.page === id ? "active" : ""}" href="#${id}"><span class="nav-icon">${icon}</span>${label}</a>`,
    )
    .join("");
}
function shell(content) {
  const u = state.user;
  return `<div class="app-shell"><aside class="sidebar">${brand()}<nav class="nav">${nav()}</nav><div class="side-bottom"><div class="profile-mini"><span class="avatar">${initials(u.owner_name)}</span><span>${esc(u.business_name)}<br><small>${esc(u.owner_name)}</small></span></div><a class="nav" href="#settings" style="margin-top:12px"><span class="nav-icon">⚙</span>Settings</a><div class="side-footer">Grow Smarter<br>with urVoice <span style="float:right;font-size:20px">→</span></div><button class="link-btn" id="logout" style="color:#bdd0c2;margin-top:12px">↪ Logout</button></div></aside><main class="main"><header class="topbar"><div class="crumb">⌂ &nbsp; Workspace &nbsp;›&nbsp; <strong>${esc(pageTitle())}</strong></div><div class="top-actions"><span>Saturday, 23 November 2025</span><span class="notify">♧<b class="badge">2</b></span><span class="avatar">${initials(u.owner_name)}</span></div></header>${content}</main></div>`;
}
function pageTitle() {
  return (
    {
      dashboard: "Dashboard",
      voice: "Voice Assistant",
      customers: "Customers",
      inventory: "Inventory",
      sales: "Sales & Reports",
      settings: "Settings",
    }[state.page] || "Workspace"
  );
}
function stat(label, value, icon, trend = "↗ Updated from database") {
  return `<div class="stat"><div class="stat-icon">${icon}</div><label>${label}</label><strong>${money(value)}</strong><span class="trend">${trend}</span></div>`;
}
function voicePill() {
  return `<div class="voice-pill"><div class="mic-mini">♩</div><div><strong><span class="green-dot">●</span> ${esc(state.user.assistant_name)} Voice Assistant</strong><small>Try saying…<br>“Show today's sales” · “Update stock”</small></div></div>`;
}
async function dashboard() {
  const [summary, overview, low, recent] = await Promise.all([
    api("/api/dashboard/summary"),
    api("/api/dashboard/sales-overview"),
    api("/api/dashboard/low-stock"),
    api("/api/dashboard/recent-transactions"),
  ]);
  state.data = { summary, overview, low, recent };
  return shell(
    `<section class="hero"><div><div class="eyebrow">Good afternoon 👋</div><h1>Here's what's happening</h1><p>Business overview for <strong>${esc(summary.businessName)}</strong>.</p></div>${voicePill()}</section><div class="stats-grid">${stat("Today's Sales", summary.sales, "₹", "↗ 12.5% vs yesterday")}${stat("Expenses", summary.expenses, "▣", "↗ 5.0% vs yesterday")}${stat("Customer Credit", summary.credit, "♟", "↗ Outstanding balance")}${stat("Products in Stock", summary.stock, "◆", "↗ Current quantity")}</div><div class="layout-2"><div class="card"><div class="card-head"><h3>▥ &nbsp;Sales Overview</h3><select class="select"><option>This Week</option></select></div><div class="bar-chart">${overview.values.map((v, i) => `<div class="bar-wrap"><div class="bars"><i class="bar" style="height:${Math.max(12, Math.min(130, (v / Math.max(...overview.values, 1)) * 130))}px"></i><i class="bar" style="height:${Math.max(9, Math.min(90, (v / Math.max(...overview.values, 1)) * 80))}px"></i></div><span class="bar-label">${overview.labels[i]}</span></div>`).join("")}</div></div><div class="card"><div class="card-head"><h3>⚠ Low Stock Alerts</h3><a class="muted" href="#inventory">View All →</a></div><div class="list">${
      low.length
        ? low
            .slice(0, 4)
            .map(
              (p) =>
                `<div class="list-item"><div class="list-main"><span class="product-dot">${productIcon(p.category)}</span><span>${esc(p.name)}<small class="muted" style="display:block">Only ${p.quantity} left</small></span></div><span class="status">Low stock</span></div>`,
            )
            .join("")
        : '<div class="empty">No low-stock products.</div>'
    }</div></div></div><div class="layout-2"><div class="card voice-card">${voicePill().replace("voice-pill", "mic-mini")}<div><h3>Ask urVoice anything</h3><p>“Show me today's sales and expenses”</p></div><button class="voice-action" onclick="location.hash='voice'">Start speaking</button></div><div class="card"><div class="card-head"><h3>◷ Recent Transactions</h3><span class="muted">View All →</span></div><div class="list">${
      recent.length
        ? recent
            .slice(0, 4)
            .map(
              (r) =>
                `<div class="list-item"><div class="list-main"><span class="product-dot">${r.type === "Sale" ? "₹" : "▣"}</span><span>${esc(r.description)}<small class="muted" style="display:block">${r.type}</small></span></div><strong>${money(r.amount)}</strong></div>`,
            )
            .join("")
        : '<div class="empty">No transactions yet.</div>'
    }</div></div></div>`,
  );
}
function productIcon(category) {
  return (
    { Groceries: "🛍", Electronics: "◉", Fashion: "◒", "Home & Living": "⌂" }[
      category
    ] || "◆"
  );
}
function pageHeader(title, subtitle) {
  return `<section class="hero"><div><div class="eyebrow">Workspace › ${title}</div><h1>${title}</h1><p>${subtitle}</p></div>${voicePill()}</section>`;
}
async function customers() {
  const rows = await api("/api/customers");
  state.data.customers = rows;
  return shell(
    `${pageHeader("Customer management", "Know every customer. Track every rupee.")}<div class="stats-grid">${stat("Total Customers", rows.length, "♟")}${stat(
      "Credit Outstanding",
      rows.reduce((a, x) => a + x.outstanding, 0),
      "₹",
    )}${stat("Collected This Month", 0, "▣")}${stat("Customers With Pending Balance", rows.filter((x) => x.outstanding > 0).length, "⚠")}</div><div class="card table-card"><div class="toolbar"><h3 style="margin:0 auto 0 0">♟ Customer ledger</h3><input class="search" id="customer-search" placeholder="⌕ Search customers…"><button class="primary" id="add-customer">＋ Add customer</button></div><table class="table"><thead><tr><th>Customer</th><th>Phone</th><th>Credit limit</th><th>Outstanding</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows.length ? rows.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td>${esc(c.phone)}</td><td>${money(c.credit_limit)}</td><td>${money(c.outstanding)}</td><td><span class="status ${c.outstanding ? "" : "good"}">${c.outstanding ? "Pending" : "Cleared"}</span></td><td><button class="link-btn pay" data-id="${c.id}">Pay</button> <button class="danger delete-customer" data-id="${c.id}">Delete</button></td></tr>`).join("") : `<tr><td colspan="6" class="empty">No customers yet. Add your first customer.</td></tr>`}</tbody></table></div>`,
  );
}
async function inventory() {
  const rows = await api("/api/products");
  state.data.products = rows;
  return shell(
    `${pageHeader("Inventory Management", "Manage your products, stock and prices with ease.")}<div class="stats-grid">${stat("Total Products", rows.length, "◆")}${stat(
      "In Stock",
      rows.reduce((a, x) => a + x.quantity, 0),
      "✓",
    )}${stat("Low Stock", rows.filter((x) => x.quantity <= x.low_stock_threshold).length, "⚠")}${stat(
      "Total Stock Value",
      rows.reduce((a, x) => a + x.quantity * x.selling_price, 0),
      "₹",
    )}</div><div class="card table-card"><div class="toolbar"><h3 style="margin:0 auto 0 0">◆ Product inventory</h3><input class="search" id="product-search" placeholder="⌕ Search products…"><button class="primary" id="add-product">＋ Add product</button></div><table class="table"><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Available stock</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows.length ? rows.map((p) => `<tr><td><span class="product-dot" style="display:inline-grid;margin-right:7px">${productIcon(p.category)}</span><strong>${esc(p.name)}</strong></td><td>${esc(p.category)}</td><td>${money(p.selling_price)}</td><td>${p.quantity}</td><td><span class="status ${p.quantity > p.low_stock_threshold ? "good" : "bad"}">${p.quantity > p.low_stock_threshold ? "In Stock" : "Low Stock"}</span></td><td><button class="link-btn stock" data-id="${p.id}" data-delta="1">＋</button><button class="link-btn stock" data-id="${p.id}" data-delta="-1">−</button> <button class="danger delete-product" data-id="${p.id}">Delete</button></td></tr>`).join("") : `<tr><td colspan="6" class="empty">No products yet. Add your first item.</td></tr>`}</tbody></table></div>`,
  );
}
async function sales() {
  const [rows, products] = await Promise.all([
    api("/api/sales"),
    api("/api/products"),
  ]);
  return shell(
    `${pageHeader("Sales & Reports", "Track your sales, expenses and view detailed reports.")}<div class="stats-grid">${stat(
      "Today's Sales",
      rows
        .filter(
          (x) =>
            x.created_at.slice(0, 10) === new Date().toISOString().slice(0, 10),
        )
        .reduce((a, x) => a + x.total_amount, 0),
      "₹",
    )}${stat("Today's Expenses", 0, "▣")}${stat(
      "Monthly Sales",
      rows.reduce((a, x) => a + x.total_amount, 0),
      "▥",
    )}${stat(
      "Estimated Profit",
      rows.reduce((a, x) => a + x.total_amount - x.cost_amount, 0),
      "♜",
    )}</div><div class="layout-2"><div class="card"><h3>▥ Sales overview</h3><div class="empty">Record a sale to populate your live sales overview.</div><button class="primary" id="record-sale">＋ Record sale</button></div><div class="card"><h3>⚡ Quick actions</h3><div class="command-row"><button class="command-chip" id="record-sale-2">Record Sale</button><button class="command-chip" id="record-expense">Record Expense</button><button class="command-chip">View Reports</button><button class="command-chip">Export Report</button></div></div></div><div class="card table-card"><h3>◷ Recent Transactions</h3><table class="table"><thead><tr><th>Date & Time</th><th>Type</th><th>Amount</th><th>Customer</th></tr></thead><tbody>${rows.length ? rows.map((r) => `<tr><td>${new Date(r.created_at).toLocaleString()}</td><td><span class="status good">Sale</span></td><td>${money(r.total_amount)}</td><td>${esc(r.customer_name || "Walk-in")}</td></tr>`).join("") : `<tr><td colspan="4" class="empty">No sales recorded yet.</td></tr>`}</tbody></table></div>`,
  );
}
async function voice() {
  return shell(
    `<section class="hero"><div><div class="eyebrow">Workspace › Voice Assistant</div><h1>${esc(state.user.assistant_name).toUpperCase()}</h1><p>Your AI Voice Assistant · Speak naturally in Tamil, English or Hindi.</p></div>${voicePill()}</section><div class="assistant"><section class="assistant-stage"><div><h2>${esc(state.user.assistant_name)}</h2><p>Speak naturally in Tamil, English or Hindi. I'll take care of the rest.</p></div><div class="robot"></div><button class="mic-button" id="mic">♩</button><div style="text-align:center;color:var(--muted);font-size:12px" id="listen-status">Ready to listen</div><div style="display:flex;gap:8px"><select id="voice-language" class="select"><option value="en-IN">English</option><option value="ta-IN">Tamil</option><option value="hi-IN">Hindi</option></select><input id="voice-input" class="search" style="flex:1" placeholder="Or type a command…"><button class="primary" id="send-command">Send</button></div></section><section class="assistant-panel"><div class="quote"><h3>♩ You Said <span class="muted" style="float:right">Live</span></h3><p id="heard">“Try: Show today's sales”</p></div><div class="quote"><h3>✦ ${esc(state.user.assistant_name)} Response</h3><p id="response">Your confirmed backend response will appear here.</p></div><div class="card"><h3>⚡ Quick Voice Commands</h3><div class="command-row">${["Show today’s sales", "Show low stock products", "Show total products", "How much does Meena owe?"].map((x) => `<button class="command-chip quick-command">${x}</button>`).join("")}</div></div><div class="voice-card"><div class="mic-mini">✓</div><div><h3>Talk. Manage. Grow.</h3><p>Your smart business assistant is always at your service.</p></div></div></section></div>`,
  );
}
async function settings() {
  const data = await api("/api/settings");
  return shell(
    `${pageHeader("Settings", "Keep your business profile and voice preferences in sync.")}<div class="layout-2"><div class="card"><h3>Business profile</h3><div class="field"><label>Business name</label><input id="business-name" value="${esc(data.business.name)}"></div><div class="field"><label>Category</label><input id="business-category" value="${esc(data.business.category)}"></div><div class="field"><label>Address</label><input id="business-address" value="${esc(data.business.address)}"></div><div class="field"><label>Phone</label><input id="business-phone" value="${esc(data.business.phone)}"></div><button class="primary" id="save-business">Save changes</button></div><div class="card"><h3>Voice assistant settings</h3><div class="field"><label>Assistant name</label><input id="assistant-name" value="${esc(data.business.assistant_name)}"></div><div class="field"><label>Default language</label><select class="select"><option>English (India)</option><option>Tamil</option><option>Hindi</option></select></div><p class="muted">Built-in command mode is active. An external AI key is optional and never exposed in the browser.</p><button class="primary" id="save-assistant">Update assistant</button></div></div>`,
  );
}
async function registerForm() {
  return `<div class="auth-wrap"><form class="auth-card" id="register-form"><div>${brand()}</div><h1>Create your workspace</h1><p>Set up urVoice for your business. Your data stays isolated to your account.</p><div id="form-error"></div><div class="form-grid"><div class="field"><label>Business owner name</label><input name="ownerName" required></div><div class="field"><label>Business name</label><input name="businessName" required></div><div class="field"><label>Username</label><input name="username" required></div><div class="field"><label>Assistant name</label><input name="assistantName" value="Jarvis" required></div><div class="field"><label>Password</label><input name="password" type="password" required></div><div class="field"><label>Confirm password</label><input name="confirmPassword" type="password" required></div></div><button class="primary">Create account</button><p style="text-align:center">Already registered? <button type="button" class="link-btn" id="show-login">Sign in</button></p></form></div>`;
}
async function loginForm() {
  return `<div class="auth-wrap"><form class="auth-card" id="login-form"><div>${brand()}</div><h1>Welcome back</h1><p>Sign in to your business workspace.</p><div id="form-error"></div><div class="field"><label>Username</label><input name="username" required></div><div class="field"><label>Password</label><input name="password" type="password" required></div><button class="primary">Sign in</button><p style="text-align:center">New to urVoice? <button type="button" class="link-btn" id="show-register">Create account</button></p></form></div>`;
}
async function render() {
  if (!state.user) {
    app.innerHTML = await loginForm();
    wireAuth();
    return;
  }
  let html = "";
  try {
    html =
      state.page === "dashboard"
        ? await dashboard()
        : state.page === "voice"
          ? await voice()
          : state.page === "customers"
            ? await customers()
            : state.page === "inventory"
              ? await inventory()
              : state.page === "sales"
                ? await sales()
                : await settings();
    app.innerHTML = html;
    wirePage();
  } catch (e) {
    app.innerHTML = shell(`<div class="card error">${esc(e.message)}</div>`);
  }
}
function wireAuth() {
  document
    .querySelector("#show-register")
    ?.addEventListener("click", async () => {
      app.innerHTML = await registerForm();
      wireAuth();
    });
  document.querySelector("#show-login")?.addEventListener("click", async () => {
    app.innerHTML = await loginForm();
    wireAuth();
  });
  document
    .querySelector("#login-form")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        state.user = (
          await api("/api/auth/login", {
            method: "POST",
            body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
          })
        ).user;
        location.hash = "dashboard";
        render();
      } catch (err) {
        document.querySelector("#form-error").innerHTML =
          `<div class="error">${esc(err.message)}</div>`;
      }
    });
  document
    .querySelector("#register-form")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        state.user = (
          await api("/api/auth/register", {
            method: "POST",
            body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
          })
        ).user;
        location.hash = "dashboard";
        render();
      } catch (err) {
        document.querySelector("#form-error").innerHTML =
          `<div class="error">${esc(err.message)}</div>`;
      }
    });
}
function wirePage() {
  document.querySelector("#logout")?.addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST" });
    state.user = null;
    render();
  });
  document.querySelectorAll(".delete-customer").forEach(
    (b) =>
      (b.onclick = async () => {
        if (confirm("Delete this customer?")) {
          await api(`/api/customers/${b.dataset.id}`, { method: "DELETE" });
          render();
        }
      }),
  );
  document.querySelectorAll(".delete-product").forEach(
    (b) =>
      (b.onclick = async () => {
        if (confirm("Delete this product?")) {
          await api(`/api/products/${b.dataset.id}`, { method: "DELETE" });
          render();
        }
      }),
  );
  document.querySelectorAll(".stock").forEach(
    (b) =>
      (b.onclick = async () => {
        await api(`/api/products/${b.dataset.id}/stock`, {
          method: "POST",
          body: JSON.stringify({ delta: Number(b.dataset.delta) }),
        });
        render();
      }),
  );
  document
    .querySelector("#add-customer")
    ?.addEventListener("click", async () => {
      const name = prompt("Customer name");
      if (name)
        await api("/api/customers", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
      render();
    });
  document
    .querySelector("#add-product")
    ?.addEventListener("click", async () => {
      const name = prompt("Product name");
      if (name)
        await api("/api/products", {
          method: "POST",
          body: JSON.stringify({
            name,
            category: "Others",
            sellingPrice: 0,
            quantity: 0,
          }),
        });
      render();
    });
  document
    .querySelector("#save-assistant")
    ?.addEventListener("click", async () => {
      const name = document.querySelector("#assistant-name").value;
      const r = await api("/api/settings/assistant", {
        method: "PUT",
        body: JSON.stringify({ assistantName: name }),
      });
      state.user.assistant_name = r.assistantName;
      toast("Assistant name updated across your workspace");
      render();
    });
  document
    .querySelector("#save-business")
    ?.addEventListener("click", async () => {
      await api("/api/settings/business", {
        method: "PUT",
        body: JSON.stringify({
          name: document.querySelector("#business-name").value,
          category: document.querySelector("#business-category").value,
          address: document.querySelector("#business-address").value,
          phone: document.querySelector("#business-phone").value,
        }),
      });
      toast("Business profile saved");
    });
  document.querySelectorAll(".quick-command").forEach(
    (b) =>
      (b.onclick = () => {
        document.querySelector("#voice-input").value = b.textContent;
        sendVoice();
      }),
  );
  document.querySelector("#send-command")?.addEventListener("click", sendVoice);
  document.querySelector("#mic")?.addEventListener("click", startRecognition);
}
async function sendVoice() {
  const input = document.querySelector("#voice-input");
  if (!input?.value.trim()) return;
  const command = input.value.trim();
  document.querySelector("#heard").textContent = `“${command}”`;
  try {
    const r = await api("/api/voice/command", {
      method: "POST",
      body: JSON.stringify({ command }),
    });
    document.querySelector("#response").textContent = r.response;
    if ("speechSynthesis" in window)
      speechSynthesis.speak(new SpeechSynthesisUtterance(r.response));
  } catch (e) {
    document.querySelector("#response").textContent = e.message;
  }
}
function startRecognition() {
  const Recognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    toast("Speech recognition is unavailable. Type a command instead.");
    return;
  }
  const rec = new Recognition();
  rec.lang = document.querySelector("#voice-language").value;
  rec.onstart = () => {
    document.querySelector("#mic").classList.add("listening");
    document.querySelector("#listen-status").textContent = "Listening…";
  };
  rec.onresult = (e) => {
    document.querySelector("#voice-input").value = e.results[0][0].transcript;
    sendVoice();
  };
  rec.onend = () => {
    document.querySelector("#mic").classList.remove("listening");
    document.querySelector("#listen-status").textContent = "Ready to listen";
  };
  rec.start();
}
window.addEventListener("hashchange", () => {
  if (location.hash.slice(1)) state.page = location.hash.slice(1);
  render();
});
(async () => {
  try {
    state.user = (await api("/api/auth/me")).user;
    state.page = location.hash.slice(1) || "dashboard";
  } catch {}
  render();
})();
