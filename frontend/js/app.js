const app = document.querySelector("#app");
const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    })[char],
  );
const money = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const state = { user: null, page: "dashboard", settings: null, notifications: { items: [], unreadCount: 0 } };

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {}),
    },
  });
  const body = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok) {
    const error = new Error(
      body?.error || body || "The request could not be completed",
    );
    error.status = response.status;
    if (
      response.status === 401 &&
      state.user &&
      !url.startsWith("/api/auth/")
    ) {
      state.user = null;
      state.settings = null;
      state.notifications = { items: [], unreadCount: 0 };
      app.innerHTML = await loginForm();
      wireAuth();
    }
    throw error;
  }
  return body;
}
function notify(message, error = false) {
  const el = document.createElement("div");
  el.className = `toast${error ? " toast-error" : ""}`;
  el.textContent = message;
  document.body.append(el);
  setTimeout(() => el.remove(), 3200);
}
function initials(name) {
  return String(name || "U").split(/\s+/).map((part) => part[0] || "").join("").slice(0, 2).toUpperCase();
}
function brand() {
  return `<div class="brand"><span class="brand-wave"><i></i><i></i><i></i><i></i><i></i></span>urVoice</div><div class="tagline">Your Business,<br>Just a Voice Away</div>`;
}
const pages = [
  ["dashboard", "▦", "Dashboard"],
  ["voice", "◉", "Voice Assistant"],
  ["customers", "♟", "Customers"],
  ["inventory", "◆", "Inventory"],
  ["sales", "▥", "Sales & Reports"],
];
function pageTitle() {
  return [...pages, ["settings", "⚙", "Settings"]].find(([id]) => id === state.page)?.[2] || "Workspace";
}
function shell(content) {
  const user = state.user;
  const date = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", year: "numeric" }).format(new Date());
  const unread = state.notifications.unreadCount;
  return `<div class="app-shell"><aside class="sidebar">${brand()}<nav class="nav" aria-label="Main navigation">${pages.map(([id, icon, label]) => `<a class="${state.page === id ? "active" : ""}" href="#${id}"><span class="nav-icon">${icon}</span>${label}</a>`).join("")}</nav><div class="side-bottom"><a class="settings-link ${state.page === "settings" ? "active" : ""}" href="#settings"><span class="nav-icon">⚙</span>Settings</a><div class="profile-mini"><span class="avatar">${initials(user.owner_name)}</span><span>${esc(user.business_name)}<br><small>${esc(user.owner_name)}</small></span></div><button class="link-btn logout" id="logout">↪ Sign out</button></div></aside><main class="main"><header class="topbar"><div class="crumb">⌂ &nbsp; Workspace &nbsp;›&nbsp; <strong>${esc(pageTitle())}</strong></div><div class="top-actions"><span>${date}</span><button class="notify" id="show-notifications" aria-label="Notifications${unread ? `, ${unread} unread` : ""}">♧${unread ? `<b class="badge">${unread}</b>` : ""}</button><span class="avatar">${initials(user.owner_name)}</span></div></header>${content}</main></div>`;
}
function header(title, subtitle) {
  return `<section class="hero"><div><div class="eyebrow">${esc(state.user.business_name)}</div><h1>${title}</h1><p>${subtitle}</p></div>${voicePill()}</section>`;
}
function voicePill() {
  return `<a class="voice-pill" href="#voice"><span class="mic-mini">♩</span><span><strong><span class="green-dot">●</span> ${esc(state.user.assistant_name)} Assistant</strong><small>Speak to check sales, stock and customer credit</small></span></a>`;
}
function stat(label, value, icon, note = "From your records") {
  const currencyValue = /sales|expenses|credit|stock value|profit/i.test(label);
  const displayValue = typeof value === "number"
    ? currencyValue ? money(value) : value.toLocaleString("en-IN")
    : esc(value);
  return `<article class="stat"><div class="stat-icon">${icon}</div><label>${esc(label)}</label><strong>${displayValue}</strong><span class="trend">${esc(note)}</span></article>`;
}
function chart(values, labels, secondValues = null) {
  const peak = Math.max(1, ...values, ...(secondValues || []));
  return `<div class="bar-chart">${values.map((value, i) => `<div class="bar-wrap"><div class="bars"><i class="bar" title="Sales: ${money(value)}" style="height:${Math.max(3, value / peak * 130)}px"></i>${secondValues ? `<i class="bar bar-secondary" title="Expenses: ${money(secondValues[i])}" style="height:${Math.max(3, secondValues[i] / peak * 130)}px"></i>` : ""}</div><span class="bar-label">${esc(labels[i])}</span></div>`).join("")}</div>`;
}
function transactionRows(rows) {
  if (!rows.length) return `<div class="empty">No transactions recorded yet.</div>`;
  return `<div class="list">${rows.map((row) => `<div class="list-item"><div class="list-main"><span class="product-dot">${row.type === "Sale" ? "₹" : "▣"}</span><span>${esc(row.description || row.customer_name || row.type)}<small class="muted" style="display:block">${esc(row.type)} · ${new Date(row.date || row.created_at).toLocaleString("en-IN")}</small></span></div><strong>${money(row.amount ?? row.total_amount)}</strong></div>`).join("")}</div>`;
}
async function dashboard() {
  const [summary, overview, low, recent] = await Promise.all([
    api("/api/dashboard/summary"),
    api("/api/dashboard/sales-overview"),
    api("/api/dashboard/low-stock"),
    api("/api/dashboard/recent-transactions"),
  ]);
  return shell(`<section class="hero"><div><div class="eyebrow">Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${esc(summary.ownerName)} 👋</div><h1>Here's what's happening</h1><p>Business overview for <strong>${esc(summary.businessName)}</strong>.</p></div>${voicePill()}</section><div class="stats-grid">${stat("Today's Sales", summary.sales, "₹")}${stat("Today's Expenses", summary.expenses, "▣")}${stat("Customer Credit", summary.credit, "♟", "Outstanding balance")}${stat("Units in Stock", summary.stock, "◆", "Across all products")}</div><div class="layout-2"><section class="card"><div class="card-head"><h3>▥ &nbsp;Sales Overview</h3><span class="muted">Last 7 days</span></div>${chart(overview.values, overview.labels)}</section><section class="card"><div class="card-head"><h3>⚠ Low Stock Alerts</h3><a class="muted" href="#inventory">View inventory →</a></div>${low.length ? `<div class="list">${low.slice(0, 5).map((product) => `<div class="list-item"><div class="list-main"><span class="product-dot">${productIcon(product.category)}</span><span>${esc(product.name)}<small class="muted" style="display:block">${product.quantity} left · threshold ${product.low_stock_threshold}</small></span></div><span class="status ${product.quantity === 0 ? "bad" : ""}">Restock</span></div>`).join("")}</div>` : `<div class="empty">All products are above their stock thresholds.</div>`}</section></div><div class="layout-2"><section class="card voice-card"><span class="mic-mini">♩</span><div><h3>Ask ${esc(state.user.assistant_name)} anything</h3><p>Check today's sales, low-stock items, or customer balances.</p></div><a class="voice-action" href="#voice">Start speaking</a></section><section class="card"><div class="card-head"><h3>◷ Recent Transactions</h3><a class="muted" href="#sales">Sales & reports →</a></div>${transactionRows(recent.slice(0, 4))}</section></div>`);
}
function productIcon(category) {
  return ({ Groceries: "▤", Electronics: "◉", Fashion: "◒", "Home & Living": "⌂" })[category] || "◆";
}
function tableEmpty(columns, message) {
  return `<tr><td class="empty" colspan="${columns}">${esc(message)}</td></tr>`;
}
function customerForm(customer = {}) {
  return `<div class="form-grid"><div class="field"><label>Name</label><input name="name" value="${esc(customer.name || "")}" required></div><div class="field"><label>Phone</label><input name="phone" value="${esc(customer.phone || "")}"></div><div class="field"><label>Address</label><input name="address" value="${esc(customer.address || "")}"></div><div class="field"><label>Credit limit (₹)</label><input name="creditLimit" type="number" min="0" step="0.01" value="${Number(customer.credit_limit || 0)}"></div>${customer.id ? "" : `<div class="field"><label>Opening balance (₹)</label><input name="outstanding" type="number" min="0" step="0.01" value="0"></div>`}</div>`;
}
async function customers() {
  const [rows, payments] = await Promise.all([
    api("/api/customers"),
    api("/api/payments"),
  ]);
  const balance = rows.reduce((sum, row) => sum + Number(row.outstanding), 0);
  const collected = rows.reduce((sum, row) => sum + Number(row.collected_this_month), 0);
  return shell(`${header("Customer management", "Know every customer. Track every rupee.")}<div class="stats-grid">${stat("Total Customers", rows.length, "♟")}${stat("Credit Outstanding", balance, "₹")}${stat("Collected This Month", collected, "✓")}${stat("With Pending Balance", rows.filter((row) => row.outstanding > 0).length, "⚠")}</div><section class="card table-card"><div class="toolbar"><h3 style="margin:0 auto 0 0">♟ Customer ledger</h3><input class="search" id="customer-search" placeholder="⌕ Search customers…" aria-label="Search customers"><select id="customer-filter" class="select"><option value="all">All balances</option><option value="pending">Pending</option><option value="cleared">Cleared</option></select><button class="primary" id="add-customer">＋ Add customer</button></div><table class="table"><thead><tr><th>Customer</th><th>Phone</th><th>Credit limit</th><th>Outstanding</th><th>Last payment</th><th>Status</th><th>Actions</th></tr></thead><tbody id="customer-rows">${rows.length ? rows.map((row) => `<tr data-search="${esc(`${row.name} ${row.phone}`.toLowerCase())}" data-status="${row.outstanding > 0 ? "pending" : "cleared"}"><td><strong>${esc(row.name)}</strong></td><td>${esc(row.phone || "—")}</td><td>${money(row.credit_limit)}</td><td>${money(row.outstanding)}</td><td>${row.last_payment ? new Date(row.last_payment).toLocaleDateString("en-IN") : "—"}</td><td><span class="status ${row.outstanding ? "" : "good"}">${row.outstanding ? "Pending" : "Cleared"}</span></td><td class="actions"><button class="link-btn edit-customer" data-id="${row.id}">Edit</button><button class="link-btn history-customer" data-id="${row.id}" data-name="${esc(row.name)}">History</button>${row.outstanding > 0 ? `<button class="link-btn pay-customer" data-id="${row.id}" data-name="${esc(row.name)}" data-outstanding="${row.outstanding}">Repay</button>` : ""}<button class="danger delete-customer" data-id="${row.id}">Delete</button></td></tr>`).join("") : tableEmpty(7, "No customers yet. Add your first customer.")}</tbody></table></section><section class="layout-2 page-lower"><div class="card"><h3>Credit at a glance</h3><p class="muted">Outstanding balance by customer</p>${rows.length ? chart(rows.slice(0, 7).map((row) => Number(row.outstanding)), rows.slice(0, 7).map((row) => row.name.split(" ")[0])) : `<div class="empty">Customer balances will appear here.</div>`}</div><div class="card"><h3>Repayment activity</h3>${payments.length ? `<div class="list">${payments.map((payment) => `<div class="list-item"><span>${esc(payment.customer_name)}<small class="muted" style="display:block">${new Date(payment.created_at).toLocaleString("en-IN")}</small></span><strong>${money(payment.amount)}</strong></div>`).join("")}</div>` : `<div class="empty">Repayments will appear here when recorded.</div>`}</div></section>`);
}
function productForm(product = {}) {
  return `<div class="form-grid"><div class="field"><label>Product name</label><input name="name" value="${esc(product.name || "")}" required></div><div class="field"><label>Category</label><input name="category" value="${esc(product.category || "Others")}" required></div><div class="field"><label>Selling price (₹)</label><input name="sellingPrice" type="number" min="0" step="0.01" value="${Number(product.selling_price || 0)}" required></div><div class="field"><label>Purchase cost (₹)</label><input name="purchasePrice" type="number" min="0" step="0.01" value="${Number(product.purchase_price || 0)}"></div><div class="field"><label>Quantity</label><input name="quantity" type="number" min="0" step="1" value="${Number(product.quantity || 0)}" required></div><div class="field"><label>Low-stock threshold</label><input name="threshold" type="number" min="0" step="1" value="${Number(product.low_stock_threshold ?? 5)}"></div><div class="field"><label>Description</label><input name="description" value="${esc(product.description || "")}"></div></div>`;
}
async function inventory() {
  const [rows, logs] = await Promise.all([api("/api/products"), api("/api/inventory/logs")]);
  const quantity = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  const groups = [...new Set(rows.map((row) => row.category || "Others"))].slice(0, 7);
  return shell(`${header("Inventory Management", "Manage your products, stock and prices with ease.")}<div class="stats-grid">${stat("Total Products", rows.length, "◆")}${stat("Units in Stock", quantity, "✓")}${stat("Low Stock", rows.filter((row) => row.quantity <= row.low_stock_threshold).length, "⚠")}${stat("Stock Value", rows.reduce((sum, row) => sum + row.quantity * row.purchase_price, 0), "₹", "At purchase cost")}</div><section class="layout-2"><div class="card"><div class="card-head"><h3>▥ Stock Overview</h3><span class="muted">Units by category</span></div>${groups.length ? chart(groups.map((category) => rows.filter((row) => row.category === category).reduce((sum, row) => sum + Number(row.quantity), 0)), groups) : `<div class="empty">Add products to see your stock overview.</div>`}</div><div class="card"><div class="card-head"><h3>⚠ Low Stock Alerts</h3><span class="muted">${rows.filter((row) => row.quantity <= row.low_stock_threshold).length} products</span></div>${rows.some((row) => row.quantity <= row.low_stock_threshold) ? `<div class="list">${rows.filter((row) => row.quantity <= row.low_stock_threshold).slice(0, 5).map((row) => `<div class="list-item"><span>${esc(row.name)}<small class="muted" style="display:block">Only ${row.quantity} left</small></span><button class="command-chip restock-product" data-id="${row.id}" data-name="${esc(row.name)}">Restock</button></div>`).join("")}</div>` : `<div class="empty">No low-stock products right now.</div>`}</div></section><section class="layout-2"><div class="card table-card"><div class="toolbar"><h3 style="margin:0 auto 0 0">◆ Product inventory</h3><input class="search" id="product-search" placeholder="⌕ Search products…"><button class="primary" id="add-product">＋ Add product</button></div><table class="table"><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Available stock</th><th>Status</th><th>Actions</th></tr></thead><tbody id="product-rows">${rows.length ? rows.map((row) => `<tr data-search="${esc(`${row.name} ${row.category}`.toLowerCase())}"><td><span class="product-dot inline-dot">${productIcon(row.category)}</span><strong>${esc(row.name)}</strong></td><td>${esc(row.category)}</td><td>${money(row.selling_price)}</td><td>${row.quantity}</td><td><span class="status ${row.quantity > row.low_stock_threshold ? "good" : "bad"}">${row.quantity > row.low_stock_threshold ? "In stock" : row.quantity ? "Low stock" : "Out of stock"}</span></td><td class="actions"><button class="link-btn edit-product" data-id="${row.id}">Edit</button><button class="link-btn adjust-product" data-id="${row.id}" data-name="${esc(row.name)}" data-quantity="${row.quantity}">Adjust</button><button class="danger delete-product" data-id="${row.id}">Delete</button></td></tr>`).join("") : tableEmpty(6, "No products yet. Add your first item.")}</tbody></table></div><section class="card activity-card"><div class="card-head"><h3>✦ AI Change Log</h3><span class="muted">Recent database activity</span></div>${logs.length ? `<div class="list">${logs.slice(0, 8).map((log) => `<div class="list-item"><span><strong>${esc(log.action)}</strong><small class="muted" style="display:block">${esc(log.details)}</small></span><small class="muted">${new Date(log.created_at).toLocaleString("en-IN")}</small></div>`).join("")}</div>` : `<div class="empty">Inventory changes will appear here.</div>`}</section></section>`);
}
function saleForm(products, customers) {
  return `<div class="form-grid"><div class="field"><label>Product</label><select name="productId" required>${products.map((row) => `<option value="${row.id}" ${row.quantity < 1 ? "disabled" : ""}>${esc(row.name)} · ${row.quantity} available · ${money(row.selling_price)}</option>`).join("")}</select></div><div class="field"><label>Quantity</label><input name="quantity" type="number" min="1" step="1" value="1" required></div><div class="field"><label>Unit price (₹)</label><input name="unitPrice" type="number" min="0" step="0.01" placeholder="Use product price"></div><div class="field"><label>Customer (optional)</label><select name="customerId"><option value="">Walk-in customer</option>${customers.map((row) => `<option value="${row.id}">${esc(row.name)}</option>`).join("")}</select></div><div class="field"><label>Payment method</label><select name="paymentMethod"><option>Cash</option><option>UPI</option><option>Card</option><option>Credit</option></select></div><div class="field"><label>Channel</label><select name="channel"><option>In-store</option><option>Online</option></select></div></div>`;
}
function expenseForm() {
  return `<div class="field"><label>Description</label><input name="description" required></div><div class="form-grid"><div class="field"><label>Category</label><input name="category" value="General"></div><div class="field"><label>Amount (₹)</label><input name="amount" type="number" min="0.01" step="0.01" required></div><div class="field"><label>Payment method</label><select name="paymentMethod"><option>Cash</option><option>UPI</option><option>Card</option><option>Bank transfer</option></select></div></div>`;
}
function showModal(title, content, submitLabel, onSubmit) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<section class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="card-head"><h3>${esc(title)}</h3><button class="close-modal link-btn" type="button" aria-label="Close">✕</button></div><form class="modal-form">${content}<div class="modal-actions"><button class="link-btn close-modal" type="button">Cancel</button><button class="primary">${esc(submitLabel)}</button></div></form></section>`;
  document.body.append(backdrop);
  backdrop.querySelectorAll(".close-modal").forEach((button) => button.addEventListener("click", () => backdrop.remove()));
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) backdrop.remove(); });
  backdrop.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type="submit"],button:not([type])');
    button.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(event.currentTarget))); backdrop.remove(); }
    catch (error) { notify(error.message, true); button.disabled = false; }
  });
}
async function sales() {
  const [rows, products, customersRows, expenses, reports, activity] = await Promise.all([
    api("/api/sales"), api("/api/products"), api("/api/customers"), api("/api/expenses"),
    api("/api/reports?period=daily"), api("/api/activity"),
  ]);
  const monthly = await api("/api/reports?period=monthly");
  const recent = [...rows.map((row) => ({ ...row, type: "Sale", date: row.created_at, amount: row.total_amount, description: row.customer_name || "Product sale" })), ...expenses.map((row) => ({ ...row, type: "Expense", date: row.created_at, amount: row.amount }))].sort((a, b) => new Date(b.date) - new Date(a.date));
  const totalSales = rows.reduce((sum, row) => sum + Number(row.total_amount), 0);
  const inStore = rows.filter((row) => row.channel !== "Online").reduce((sum, row) => sum + Number(row.total_amount), 0);
  return shell(`${header("Sales & Reports", "Track your sales, expenses and business performance.")}<div class="stats-grid">${stat("Today's Sales", reports.sales, "₹")}${stat("Today's Expenses", reports.expenses, "▣")}${stat("Monthly Sales", monthly.sales, "▥")}${stat("Estimated Profit", monthly.profit, "♜", "Sales less product costs and expenses")}</div><section class="layout-2 sales-layout"><div class="card"><div class="card-head"><h3>▥ Sales & Expenses</h3><span class="muted">Last 7 days · INR</span></div>${chart(reports.chart.map((row) => row.sales), reports.chart.map((row) => row.label), reports.chart.map((row) => row.expenses))}<div class="chart-legend"><span>● Sales</span><span>● Expenses</span></div></div><div class="card quick-actions"><h3>⚡ Quick actions</h3><button class="command-chip" id="record-sale">＋ Record sale</button><button class="command-chip" id="record-expense">＋ Record expense</button><label class="field report-period"><span>Report period</span><select id="report-period" class="select"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly" selected>Monthly</option><option value="yearly">Yearly</option></select></label><div id="report-summary" class="muted">Monthly sales ${money(monthly.sales)} · Expenses ${money(monthly.expenses)}</div><a class="command-chip export-link" href="/api/reports/export.csv">⇩ Export Excel (CSV)</a><button class="command-chip" id="print-report">▤ Print / Save as PDF</button></div></section><section class="layout-2"><div class="card table-card"><div class="card-head"><h3>◷ Recent Transactions</h3><span class="muted">${recent.length} records</span></div><table class="table"><thead><tr><th>Date & time</th><th>Type</th><th>Amount</th><th>Details</th></tr></thead><tbody>${recent.length ? recent.slice(0, 10).map((row) => `<tr><td>${new Date(row.date).toLocaleString("en-IN")}</td><td><span class="status ${row.type === "Sale" ? "good" : ""}">${row.type}</span></td><td>${money(row.amount)}</td><td>${esc(row.description || row.category || "—")}</td></tr>`).join("") : tableEmpty(4, "No sales or expenses recorded yet.")}</tbody></table></div><div class="card"><div class="card-head"><h3>Sales summary</h3><span class="muted">All recorded sales</span></div><div class="summary-ring" style="--share:${totalSales ? inStore / totalSales * 100 : 0}%"><div><strong>${money(totalSales)}</strong><small>Total sales</small></div></div><div class="summary-legend"><span>In-store <strong>${money(inStore)}</strong></span><span>Online <strong>${money(totalSales - inStore)}</strong></span></div><hr><h3>✦ AI Change Log</h3>${activity.length ? `<div class="list">${activity.slice(0, 4).map((row) => `<div class="list-item"><span>${esc(row.type)}<small class="muted" style="display:block">${esc(row.details)}</small></span><small class="muted">${new Date(row.created_at).toLocaleDateString("en-IN")}</small></div>`).join("")}</div>` : `<div class="empty">Recorded activity will appear here.</div>`}</div></section>`);
}
async function voice() {
  const [activity, preferences] = await Promise.all([api("/api/voice/activity"), api("/api/settings")]);
  state.settings = preferences.settings;
  return shell(`<section class="hero"><div><div class="eyebrow">Your business voice assistant</div><h1 class="assistant-name">${esc(state.user.assistant_name)}</h1><p>Speak naturally in Tamil, English or Hindi. Your commands run against your business records.</p></div></section><section class="assistant voice-workspace"><div class="assistant-stage"><div><span class="eyebrow">Ready when you are</span><h2>Talk. Manage. Grow.</h2><p>Ask for live figures or try supported stock and credit commands.</p></div><div class="waveform" aria-hidden="true">${Array.from({ length: 27 }, (_, i) => `<i style="--i:${i}"></i>`).join("")}</div><button class="mic-button" id="mic" aria-label="Start voice recognition">♩</button><div class="listen-status" id="listen-status" role="status">Ready to listen</div><div class="voice-input-row"><select id="voice-language" class="select"><option value="en-IN" ${preferences.settings.assistant_language === "en-IN" ? "selected" : ""}>English</option><option value="ta-IN" ${preferences.settings.assistant_language === "ta-IN" ? "selected" : ""}>தமிழ் · Tamil</option><option value="hi-IN" ${preferences.settings.assistant_language === "hi-IN" ? "selected" : ""}>हिन्दी · Hindi</option></select><input id="voice-input" class="search" placeholder="Or type a command…" aria-label="Type a voice command"><button class="primary" id="send-command">Send</button></div></div><div class="assistant-panel"><div class="quote"><h3>♩ You said</h3><p id="heard">Try a command to get started.</p></div><div class="quote response-quote"><h3>✦ ${esc(state.user.assistant_name)} response</h3><p id="response">Responses are based on your saved business data.</p></div><div class="card"><h3>⚡ Quick commands</h3><div class="command-row">${["Show today's sales", "Show today's expenses", "Show low stock products", "Show total products", "Show customer credit"].map((command) => `<button class="command-chip quick-command">${command}</button>`).join("")}</div></div></div></section><section class="card page-lower"><div class="card-head"><h3>Recent voice activity</h3><span class="muted">Saved to your business</span></div>${activity.length ? `<div class="list">${activity.slice(0, 6).map((row) => `<div class="list-item"><span><strong>${esc(row.command)}</strong><small class="muted" style="display:block">${esc(row.response)}</small></span><small class="muted">${new Date(row.created_at).toLocaleString("en-IN")}</small></div>`).join("")}</div>` : `<div class="empty">Your recent voice commands will appear here.</div>`}</section>`);
}
async function settings() {
  const data = await api("/api/settings");
  state.settings = data.settings;
  const prefs = data.settings;
  return shell(`${header("Settings", "Manage your business profile and workspace preferences.")}<section class="layout-2"><form class="card settings-form" id="business-form"><h3>Business information</h3><div class="field"><label>Business owner</label><input name="ownerName" value="${esc(state.user.owner_name)}" required></div><div class="field"><label>Business name</label><input name="name" value="${esc(data.business.name)}" required></div><div class="form-grid"><div class="field"><label>Category</label><input name="category" value="${esc(data.business.category)}"></div><div class="field"><label>Phone</label><input name="phone" value="${esc(data.business.phone)}"></div></div><div class="field"><label>Address</label><input name="address" value="${esc(data.business.address)}"></div><div class="field"><label>Assistant name</label><input name="assistantName" value="${esc(data.business.assistant_name)}" required></div><button class="primary">Save profile</button></form><form class="card settings-form" id="preferences-form"><h3>Voice & appearance</h3><div class="field"><label>Default voice language</label><select name="assistantLanguage"><option value="en-IN" ${prefs.assistant_language === "en-IN" ? "selected" : ""}>English (India)</option><option value="ta-IN" ${prefs.assistant_language === "ta-IN" ? "selected" : ""}>Tamil</option><option value="hi-IN" ${prefs.assistant_language === "hi-IN" ? "selected" : ""}>Hindi</option></select></div><div class="field"><label>Speech speed (${Number(prefs.speech_speed).toFixed(1)}×)</label><input name="speechSpeed" type="number" min="0.5" max="2" step="0.1" value="${prefs.speech_speed}"></div><label class="check-field"><input name="voiceOutput" type="checkbox" ${prefs.voice_output ? "checked" : ""}> Speak assistant responses aloud</label><div class="field"><label>Appearance</label><select name="appearance"><option value="light" ${prefs.appearance === "light" ? "selected" : ""}>Light</option><option value="dark" ${prefs.appearance === "dark" ? "selected" : ""}>Dark</option><option value="system" ${prefs.appearance === "system" ? "selected" : ""}>System</option></select></div><div class="field"><label>Default low-stock threshold</label><input name="defaultLowStockThreshold" type="number" min="0" step="1" value="${prefs.default_low_stock_threshold}"></div><label class="check-field"><input name="lowStockAlerts" type="checkbox" ${prefs.low_stock_alerts ? "checked" : ""}> Low-stock notifications</label><label class="check-field"><input name="customerAlerts" type="checkbox" ${prefs.customer_alerts ? "checked" : ""}> Customer credit notifications</label><button class="primary">Save preferences</button></form></section><section class="layout-2 page-lower"><form class="card settings-form" id="password-form"><h3>Change password</h3><div class="field"><label>Current password</label><input name="currentPassword" type="password" required></div><div class="field"><label>New password (at least 8 characters)</label><input name="newPassword" type="password" minlength="8" required></div><button class="primary">Update password</button></form><section class="card"><h3>Data export & backup</h3><p class="muted">Download a JSON backup of this business's records. The export only includes data you own.</p><button class="primary" id="download-backup">Download data backup</button></section></section>`);
}
async function loginForm() {
  return `<div class="auth-wrap"><form class="auth-card" id="login-form"><div>${brand()}</div><h1>Welcome back</h1><p>Sign in to your business workspace.</p><div id="form-error"></div><div class="field"><label>Username</label><input name="username" autocomplete="username" required></div><div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div><button class="primary">Sign in</button><p class="auth-switch">New to urVoice? <button type="button" class="link-btn" id="show-register">Create account</button></p></form></div>`;
}
function registerForm() {
  return `<div class="auth-wrap"><form class="auth-card" id="register-form"><div>${brand()}</div><h1>Create your workspace</h1><p>Your business records are private to your account.</p><div id="form-error"></div><div class="form-grid"><div class="field"><label>Owner name</label><input name="ownerName" required></div><div class="field"><label>Business name</label><input name="businessName" required></div><div class="field"><label>Username</label><input name="username" autocomplete="username" required></div><div class="field"><label>Assistant name</label><input name="assistantName" value="Jarvis" required></div><div class="field"><label>Password (at least 8 characters)</label><input name="password" type="password" minlength="8" autocomplete="new-password" required></div><div class="field"><label>Confirm password</label><input name="confirmPassword" type="password" minlength="8" autocomplete="new-password" required></div></div><button class="primary">Create account</button><p class="auth-switch">Already registered? <button type="button" class="link-btn" id="show-login">Sign in</button></p></form></div>`;
}
async function render() {
  if (!state.user) {
    app.innerHTML = await loginForm();
    wireAuth();
    return;
  }
  try {
    state.notifications = await api("/api/notifications");
    const view = ({ dashboard, voice, customers, inventory, sales, settings })[state.page] || dashboard;
    app.innerHTML = await view();
    document.body.dataset.theme = state.settings?.appearance || "light";
    wirePage();
  } catch (error) {
    if (error.status === 401 || !state.user) {
      state.user = null;
      state.settings = null;
      app.innerHTML = await loginForm();
      wireAuth();
      return;
    }
    app.innerHTML = shell(`<section class="card error"><strong>Couldn't load ${esc(pageTitle())}.</strong><p>${esc(error.message)}</p><button class="primary" id="retry-page">Try again</button></section>`);
    document.querySelector("#retry-page")?.addEventListener("click", render);
  }
}
function wireAuth() {
  document.querySelector("#show-register")?.addEventListener("click", () => { app.innerHTML = registerForm(); wireAuth(); });
  document.querySelector("#show-login")?.addEventListener("click", async () => { app.innerHTML = await loginForm(); wireAuth(); });
  for (const [selector, endpoint] of [["#login-form", "/api/auth/login"], ["#register-form", "/api/auth/register"]]) {
    document.querySelector(selector)?.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        state.user = (await api(endpoint, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) })).user;
        state.settings = (await api("/api/settings")).settings;
        state.page = "dashboard";
        location.hash = "dashboard";
        await render();
      } catch (error) {
        document.querySelector("#form-error").innerHTML = `<div class="error">${esc(error.message)}</div>`;
      }
    });
  }
}
function formValues(form) {
  return Object.fromEntries(new FormData(form));
}
function wirePage() {
  document.querySelector("#show-notifications")?.addEventListener("click", () => {
    const items = state.notifications.items;
    const content = items.length
      ? `<div class="list">${items.map((item) => `<div class="list-item ${item.read_at ? "notification-read" : ""}"><span><strong>${esc(item.type.replace("-", " "))}</strong><small class="muted" style="display:block">${esc(item.message)}</small></span><small class="muted">${new Date(item.created_at).toLocaleString("en-IN")}</small></div>`).join("")}</div>`
      : `<div class="empty">You're all caught up.</div>`;
    showModal(
      "Notifications",
      content,
      state.notifications.unreadCount ? "Mark all read" : "Close",
      async () => {
        await api("/api/notifications/read-all", { method: "POST" });
        await render();
      },
    );
  });
  document.querySelector("#logout")?.addEventListener("click", async () => {
    try { await api("/api/auth/logout", { method: "POST" }); state.user = null; await render(); }
    catch (error) { notify(error.message, true); }
  });
  document.querySelector("#add-customer")?.addEventListener("click", () => showModal("Add customer", customerForm(), "Save customer", async (values) => {
    await api("/api/customers", { method: "POST", body: JSON.stringify(values) }); await render();
  }));
  document.querySelectorAll(".edit-customer").forEach((button) => button.addEventListener("click", async () => {
    const customer = state.page === "customers" ? await api("/api/customers") : [];
    const row = customer.find((item) => item.id === Number(button.dataset.id));
    if (!row) return notify("Customer record not found. Refresh and try again.", true);
    showModal("Edit customer", customerForm(row), "Save changes", async (values) => {
      await api(`/api/customers/${row.id}`, { method: "PUT", body: JSON.stringify(values) }); await render();
    });
  }));
  document.querySelectorAll(".delete-customer").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this customer and their payment history?")) return;
    try { await api(`/api/customers/${button.dataset.id}`, { method: "DELETE" }); await render(); }
    catch (error) { notify(error.message, true); }
  }));
  document.querySelectorAll(".pay-customer").forEach((button) => button.addEventListener("click", () => showModal(`Record repayment · ${button.dataset.name}`, `<p class="muted">Outstanding: ${money(button.dataset.outstanding)}</p><div class="field"><label>Payment amount (₹)</label><input name="amount" type="number" min="0.01" max="${button.dataset.outstanding}" step="0.01" required></div>`, "Record payment", async (values) => {
    await api(`/api/customers/${button.dataset.id}/payments`, { method: "POST", body: JSON.stringify(values) }); await render();
  })));
  document.querySelectorAll(".history-customer").forEach((button) => button.addEventListener("click", async () => {
    try {
      const payments = await api(`/api/customers/${button.dataset.id}/payments`);
      showModal(`Payment history · ${button.dataset.name}`, payments.length ? `<div class="list">${payments.map((payment) => `<div class="list-item"><span>Repayment<small class="muted" style="display:block">${new Date(payment.created_at).toLocaleString("en-IN")}</small></span><strong>${money(payment.amount)}</strong></div>`).join("")}</div>` : `<div class="empty">No payments recorded for this customer.</div>`, "Close", async () => {});
    } catch (error) { notify(error.message, true); }
  }));
  const filterCustomers = () => {
    const search = document.querySelector("#customer-search")?.value.toLowerCase() || "";
    const status = document.querySelector("#customer-filter")?.value || "all";
    document.querySelectorAll("#customer-rows tr[data-search]").forEach((row) => {
      row.hidden = !row.dataset.search.includes(search) || (status !== "all" && row.dataset.status !== status);
    });
  };
  document.querySelector("#customer-search")?.addEventListener("input", filterCustomers);
  document.querySelector("#customer-filter")?.addEventListener("change", filterCustomers);

  document.querySelector("#add-product")?.addEventListener("click", () => showModal("Add product", productForm(), "Save product", async (values) => {
    await api("/api/products", { method: "POST", body: JSON.stringify(values) }); await render();
  }));
  document.querySelectorAll(".edit-product").forEach((button) => button.addEventListener("click", async () => {
    const product = (await api("/api/products")).find((item) => item.id === Number(button.dataset.id));
    if (!product) return notify("Product record not found. Refresh and try again.", true);
    showModal("Edit product", productForm(product), "Save changes", async (values) => {
      await api(`/api/products/${product.id}`, { method: "PUT", body: JSON.stringify(values) }); await render();
    });
  }));
  document.querySelectorAll(".delete-product").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this product? Products with recorded sales cannot be removed.")) return;
    try { await api(`/api/products/${button.dataset.id}`, { method: "DELETE" }); await render(); }
    catch (error) { notify(error.message, true); }
  }));
  document.querySelectorAll(".adjust-product,.restock-product").forEach((button) => button.addEventListener("click", () => {
    const restock = button.classList.contains("restock-product");
    showModal(restock ? `Restock · ${button.dataset.name}` : `Adjust stock · ${button.dataset.name}`, `<p class="muted">Current stock: ${button.dataset.quantity ?? "shown in the inventory list"} units</p><div class="field"><label>Quantity change ${restock ? "(units to add)" : "(use a negative number to remove)"}</label><input name="delta" type="number" step="1" min="${restock ? 1 : ""}" value="${restock ? 10 : 1}" required></div>`, "Update stock", async (values) => {
      const delta = Number(values.delta);
      if (restock && delta < 1) throw new Error("Restock quantity must be at least one");
      await api(`/api/products/${button.dataset.id}/stock`, { method: "POST", body: JSON.stringify({ delta }) }); await render();
    });
  }));
  document.querySelector("#product-search")?.addEventListener("input", (event) => {
    const term = event.target.value.toLowerCase();
    document.querySelectorAll("#product-rows tr[data-search]").forEach((row) => { row.hidden = !row.dataset.search.includes(term); });
  });

  document.querySelector("#record-sale")?.addEventListener("click", async () => {
    try {
      const [products, customersRows] = await Promise.all([api("/api/products"), api("/api/customers")]);
      if (!products.length) return notify("Add a product before recording a sale.", true);
      showModal("Record sale", saleForm(products, customersRows), "Save sale", async (values) => {
        const sale = await api("/api/sales", { method: "POST", body: JSON.stringify(values) });
        notify(`Sale saved · ${money(sale.total)}`); await render();
      });
    } catch (error) { notify(error.message, true); }
  });
  document.querySelector("#record-expense")?.addEventListener("click", () => showModal("Record expense", expenseForm(), "Save expense", async (values) => {
    await api("/api/expenses", { method: "POST", body: JSON.stringify(values) }); await render();
  }));
  document.querySelector("#report-period")?.addEventListener("change", async (event) => {
    try {
      const report = await api(`/api/reports?period=${encodeURIComponent(event.target.value)}`);
      document.querySelector("#report-summary").textContent = `${event.target.value[0].toUpperCase()}${event.target.value.slice(1)} sales ${money(report.sales)} · Expenses ${money(report.expenses)} · Profit ${money(report.profit)}`;
    } catch (error) { notify(error.message, true); }
  });
  document.querySelector("#print-report")?.addEventListener("click", () => window.print());

  document.querySelectorAll(".quick-command").forEach((button) => button.addEventListener("click", () => {
    document.querySelector("#voice-input").value = button.textContent;
    sendVoice();
  }));
  document.querySelector("#send-command")?.addEventListener("click", sendVoice);
  document.querySelector("#voice-input")?.addEventListener("keydown", (event) => { if (event.key === "Enter") sendVoice(); });
  document.querySelector("#mic")?.addEventListener("click", startRecognition);
  document.querySelector("#business-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    try {
      await api("/api/settings/profile", { method: "PUT", body: JSON.stringify(values) });
      const result = await api("/api/settings/business", { method: "PUT", body: JSON.stringify(values) });
      const assistant = await api("/api/settings/assistant", { method: "PUT", body: JSON.stringify(values) });
      state.user.owner_name = values.ownerName;
      state.user.business_name = values.name;
      state.user.assistant_name = assistant.assistantName;
      notify("Business profile saved."); await render();
    } catch (error) { notify(error.message, true); }
  });
  document.querySelector("#preferences-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formValues(form);
    values.voiceOutput = form.elements.voiceOutput.checked;
    values.lowStockAlerts = form.elements.lowStockAlerts.checked;
    values.customerAlerts = form.elements.customerAlerts.checked;
    try {
      await api("/api/settings/preferences", { method: "PUT", body: JSON.stringify(values) });
      state.settings = { ...state.settings, assistant_language: values.assistantLanguage, appearance: values.appearance };
      notify("Preferences saved."); await render();
    } catch (error) { notify(error.message, true); }
  });
  document.querySelector("#password-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await api("/api/settings/password", { method: "PUT", body: JSON.stringify(formValues(event.currentTarget)) }); notify("Password updated."); event.currentTarget.reset(); }
    catch (error) { notify(error.message, true); }
  });
  document.querySelector("#download-backup")?.addEventListener("click", async () => {
    try {
      const backup = await api("/api/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "urvoice-backup.json"; link.click(); URL.revokeObjectURL(url);
    } catch (error) { notify(error.message, true); }
  });
}
async function sendVoice() {
  const input = document.querySelector("#voice-input");
  if (!input?.value.trim()) return;
  const command = input.value.trim();
  document.querySelector("#heard").textContent = `“${command}”`;
  const response = document.querySelector("#response");
  response.textContent = "Checking your business records…";
  try {
    const result = await api("/api/voice/command", { method: "POST", body: JSON.stringify({ command }) });
    response.textContent = result.response;
    if (state.settings?.voice_output && "speechSynthesis" in window) {
      const utterance = new SpeechSynthesisUtterance(result.response);
      utterance.lang = document.querySelector("#voice-language")?.value || state.settings.assistant_language;
      utterance.rate = Number(state.settings.speech_speed || 1);
      speechSynthesis.speak(utterance);
    }
    const status = document.querySelector("#listen-status");
    if (status) status.textContent = "Command completed";
  } catch (error) {
    response.textContent = error.message;
    notify(error.message, true);
  }
}
function startRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return notify("Speech recognition is unavailable in this browser. Type a command instead.", true);
  const recognition = new Recognition();
  recognition.lang = document.querySelector("#voice-language").value;
  recognition.interimResults = false;
  recognition.onstart = () => {
    document.querySelector("#mic").classList.add("listening");
    document.querySelector("#listen-status").textContent = "Listening…";
  };
  recognition.onerror = (event) => {
    document.querySelector("#listen-status").textContent = "Couldn't hear that. Try again or type your command.";
    notify(`Speech recognition: ${event.error}.`, true);
  };
  recognition.onresult = (event) => {
    document.querySelector("#voice-input").value = event.results[0][0].transcript;
    sendVoice();
  };
  recognition.onend = () => document.querySelector("#mic")?.classList.remove("listening");
  try { recognition.start(); }
  catch (error) { notify(error.message, true); }
}
window.addEventListener("hashchange", () => {
  const requested = location.hash.slice(1);
  state.page = [...pages, ["settings"]].some(([id]) => id === requested) ? requested : "dashboard";
  render();
});
(async () => {
  try {
    state.user = (await api("/api/auth/me")).user;
    state.page = location.hash.slice(1) || "dashboard";
    if (state.user) {
      const settings = await api("/api/settings");
      state.settings = settings.settings;
    }
  } catch {
    state.user = null;
  }
  render();
})();
