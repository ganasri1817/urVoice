import "dotenv/config";
import express from "express";
import session from "express-session";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const dataDir = path.resolve(
  process.env.DATABASE_PATH
    ? path.dirname(process.env.DATABASE_PATH)
    : path.join(root, "data"),
);
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = process.env.DATABASE_PATH || path.join(dataDir, "urvoice.db");
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");
db.exec(fs.readFileSync(path.join(root, "database/schema.sql"), "utf8"));

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "urvoice-local-session-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
);
app.use(express.static(path.join(root, "frontend")));

const money = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const today = () => new Date().toISOString().slice(0, 10);
const businessFor = (userId) =>
  db.prepare("SELECT * FROM businesses WHERE user_id = ?").get(userId);
const requireAuth = (req, res, next) => {
  if (!req.session.userId)
    return res.status(401).json({ error: "Authentication required" });
  req.business = businessFor(req.session.userId);
  if (!req.business)
    return res.status(401).json({ error: "Business profile not found" });
  next();
};
const safeUser = (userId) =>
  db
    .prepare(
      `SELECT u.id, u.owner_name, u.username, b.id business_id, b.name business_name,
  b.assistant_name, b.category, b.address, b.phone, b.currency FROM users u JOIN businesses b ON b.user_id=u.id WHERE u.id=?`,
    )
    .get(userId);

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, service: "urVoice", database: dbPath }),
);
app.post("/api/auth/register", (req, res) => {
  const {
    ownerName,
    businessName,
    username,
    password,
    confirmPassword,
    assistantName = "Jarvis",
  } = req.body;
  if (!ownerName || !businessName || !username || !password)
    return res.status(400).json({ error: "Complete all required fields" });
  if (password !== confirmPassword)
    return res.status(400).json({ error: "Passwords do not match" });
  if (password.length < 6)
    return res
      .status(400)
      .json({ error: "Password must be at least 6 characters" });
  try {
    const create = db.transaction(() => {
      const user = db
        .prepare(
          "INSERT INTO users (owner_name, username, password_hash) VALUES (?, ?, ?)",
        )
        .run(
          ownerName.trim(),
          username.trim().toLowerCase(),
          bcrypt.hashSync(password, 10),
        );
      const business = db
        .prepare(
          "INSERT INTO businesses (user_id, name, assistant_name) VALUES (?, ?, ?)",
        )
        .run(
          user.lastInsertRowid,
          businessName.trim(),
          String(assistantName).trim() || "Jarvis",
        );
      db.prepare("INSERT INTO settings (business_id) VALUES (?)").run(
        business.lastInsertRowid,
      );
      return Number(user.lastInsertRowid);
    });
    req.session.userId = create();
    res.status(201).json({ user: safeUser(req.session.userId) });
  } catch (error) {
    res
      .status(409)
      .json({
        error: error.code?.includes("UNIQUE")
          ? "Username already exists"
          : error.message,
      });
  }
});
app.post("/api/auth/login", (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE username=?").get(
    String(req.body.username || "")
      .trim()
      .toLowerCase(),
  );
  if (!user || !bcrypt.compareSync(req.body.password || "", user.password_hash))
    return res.status(401).json({ error: "Invalid username or password" });
  req.session.userId = user.id;
  res.json({ user: safeUser(user.id) });
});
app.post("/api/auth/logout", (req, res) =>
  req.session.destroy(() => res.json({ ok: true })),
);
app.get("/api/auth/me", (req, res) =>
  req.session.userId
    ? res.json({ user: safeUser(req.session.userId) })
    : res.status(401).json({ error: "Not logged in" }),
);

app.get("/api/dashboard/summary", requireAuth, (req, res) => {
  const id = req.business.id;
  const sales = db
    .prepare(
      "SELECT COALESCE(SUM(total_amount),0) total FROM sales WHERE business_id=? AND date(created_at)=date('now','localtime')",
    )
    .get(id).total;
  const expenses = db
    .prepare(
      "SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE business_id=? AND date(created_at)=date('now','localtime')",
    )
    .get(id).total;
  const credit = db
    .prepare(
      "SELECT COALESCE(SUM(outstanding),0) total FROM customers WHERE business_id=?",
    )
    .get(id).total;
  const stock = db
    .prepare(
      "SELECT COALESCE(SUM(quantity),0) total FROM products WHERE business_id=?",
    )
    .get(id).total;
  res.json({
    sales,
    expenses,
    credit,
    stock,
    ownerName: safeUser(req.session.userId).owner_name,
    businessName: req.business.name,
    assistantName: req.business.assistant_name,
  });
});
app.get("/api/dashboard/sales-overview", requireAuth, (req, res) => {
  const rows = db
    .prepare(
      "SELECT strftime('%w', created_at, 'localtime') day, COALESCE(SUM(total_amount),0) value FROM sales WHERE business_id=? AND date(created_at)>=date('now','-6 days','localtime') GROUP BY day",
    )
    .all(req.business.id);
  const values = Array.from(
    { length: 7 },
    (_, i) => rows.find((r) => Number(r.day) === (i + 1) % 7)?.value || 0,
  );
  res.json({
    labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    values,
  });
});
app.get("/api/dashboard/low-stock", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT * FROM products WHERE business_id=? AND quantity<=low_stock_threshold ORDER BY quantity ASC",
      )
      .all(req.business.id),
  ),
);
app.get("/api/dashboard/recent-transactions", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        `SELECT created_at date, 'Sale' type, total_amount amount, 'Product purchase' description FROM sales WHERE business_id=? UNION ALL SELECT created_at date, 'Expense' type, amount, description FROM expenses WHERE business_id=? ORDER BY date DESC LIMIT 8`,
      )
      .all(req.business.id, req.business.id),
  ),
);

app.get("/api/customers", requireAuth, (req, res) =>
  res.json(
    db
      .prepare("SELECT * FROM customers WHERE business_id=? ORDER BY name")
      .all(req.business.id),
  ),
);
app.post("/api/customers", requireAuth, (req, res) => {
  const r = req.body;
  if (!r.name)
    return res.status(400).json({ error: "Customer name is required" });
  const result = db
    .prepare(
      "INSERT INTO customers (business_id,name,phone,address,credit_limit,outstanding) VALUES (?,?,?,?,?,?)",
    )
    .run(
      req.business.id,
      r.name,
      r.phone || "",
      r.address || "",
      Number(r.creditLimit || 0),
      Number(r.outstanding || 0),
    );
  res
    .status(201)
    .json(
      db
        .prepare("SELECT * FROM customers WHERE id=?")
        .get(result.lastInsertRowid),
    );
});
app.put("/api/customers/:id", requireAuth, (req, res) => {
  const r = req.body;
  const out = db
    .prepare(
      "UPDATE customers SET name=?,phone=?,address=?,credit_limit=?,outstanding=? WHERE id=? AND business_id=?",
    )
    .run(
      r.name,
      r.phone || "",
      r.address || "",
      Number(r.creditLimit || 0),
      Number(r.outstanding || 0),
      req.params.id,
      req.business.id,
    );
  if (!out.changes)
    return res.status(404).json({ error: "Customer not found" });
  res.json({ ok: true });
});
app.delete("/api/customers/:id", requireAuth, (req, res) => {
  const out = db
    .prepare("DELETE FROM customers WHERE id=? AND business_id=?")
    .run(req.params.id, req.business.id);
  res.json({ ok: Boolean(out.changes) });
});
app.post("/api/customers/:id/payments", requireAuth, (req, res) => {
  const amount = Number(req.body.amount);
  if (!amount || amount <= 0)
    return res.status(400).json({ error: "Enter a valid payment" });
  const tx = db.transaction(() => {
    db.prepare(
      "INSERT INTO payments (business_id,customer_id,amount) VALUES (?,?,?)",
    ).run(req.business.id, req.params.id, amount);
    db.prepare(
      "UPDATE customers SET outstanding=MAX(0,outstanding-?) WHERE id=? AND business_id=?",
    ).run(amount, req.params.id, req.business.id);
  });
  tx();
  res.json({ ok: true });
});

app.get("/api/products", requireAuth, (req, res) =>
  res.json(
    db
      .prepare("SELECT * FROM products WHERE business_id=? ORDER BY name")
      .all(req.business.id),
  ),
);
app.post("/api/products", requireAuth, (req, res) => {
  const r = req.body;
  if (!r.name)
    return res.status(400).json({ error: "Product name is required" });
  const out = db
    .prepare(
      "INSERT INTO products (business_id,name,category,description,selling_price,purchase_price,quantity,low_stock_threshold) VALUES (?,?,?,?,?,?,?,?)",
    )
    .run(
      req.business.id,
      r.name,
      r.category || "Others",
      r.description || "",
      Number(r.sellingPrice || 0),
      Number(r.purchasePrice || 0),
      Math.max(0, Number(r.quantity || 0)),
      Math.max(0, Number(r.threshold || 5)),
    );
  db.prepare(
    "INSERT INTO inventory_logs (business_id,product_id,action,details) VALUES (?,?,?,?)",
  ).run(
    req.business.id,
    out.lastInsertRowid,
    "Added product",
    `Added ${r.name}`,
  );
  res.status(201).json({ id: out.lastInsertRowid });
});
app.put("/api/products/:id", requireAuth, (req, res) => {
  const r = req.body;
  const out = db
    .prepare(
      "UPDATE products SET name=?,category=?,selling_price=?,purchase_price=?,quantity=?,low_stock_threshold=? WHERE id=? AND business_id=?",
    )
    .run(
      r.name,
      r.category,
      Number(r.sellingPrice),
      Number(r.purchasePrice || 0),
      Math.max(0, Number(r.quantity)),
      Math.max(0, Number(r.threshold || 5)),
      req.params.id,
      req.business.id,
    );
  if (!out.changes) return res.status(404).json({ error: "Product not found" });
  res.json({ ok: true });
});
app.delete("/api/products/:id", requireAuth, (req, res) => {
  const out = db
    .prepare("DELETE FROM products WHERE id=? AND business_id=?")
    .run(req.params.id, req.business.id);
  res.json({ ok: Boolean(out.changes) });
});
app.post("/api/products/:id/stock", requireAuth, (req, res) => {
  const delta = Number(req.body.delta);
  const product = db
    .prepare("SELECT * FROM products WHERE id=? AND business_id=?")
    .get(req.params.id, req.business.id);
  if (!product) return res.status(404).json({ error: "Product not found" });
  if (product.quantity + delta < 0)
    return res.status(400).json({ error: "Stock cannot become negative" });
  db.prepare("UPDATE products SET quantity=quantity+? WHERE id=?").run(
    delta,
    product.id,
  );
  db.prepare(
    "INSERT INTO inventory_logs (business_id,product_id,action,details) VALUES (?,?,?,?)",
  ).run(
    req.business.id,
    product.id,
    delta >= 0 ? "Stock increased" : "Stock decreased",
    `${product.name}: ${product.quantity} → ${product.quantity + delta}`,
  );
  res.json({ ok: true });
});

app.get("/api/sales", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        `SELECT s.*, c.name customer_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.business_id=? ORDER BY s.created_at DESC`,
      )
      .all(req.business.id),
  ),
);
app.post("/api/sales", requireAuth, (req, res) => {
  const r = req.body;
  const product = db
    .prepare("SELECT * FROM products WHERE id=? AND business_id=?")
    .get(r.productId, req.business.id);
  const quantity = Number(r.quantity || 0);
  if (!product || quantity <= 0)
    return res
      .status(400)
      .json({ error: "Select a valid product and quantity" });
  if (product.quantity < quantity)
    return res
      .status(400)
      .json({ error: `Only ${product.quantity} units are available` });
  const total = Number(r.unitPrice || product.selling_price) * quantity;
  const tx = db.transaction(() => {
    const sale = db
      .prepare(
        "INSERT INTO sales (business_id,customer_id,total_amount,cost_amount,payment_method,channel) VALUES (?,?,?,?,?,?)",
      )
      .run(
        req.business.id,
        r.customerId || null,
        total,
        product.purchase_price * quantity,
        r.paymentMethod || "Cash",
        r.channel || "In-store",
      );
    db.prepare(
      "INSERT INTO sale_items (sale_id,product_id,quantity,unit_price,unit_cost) VALUES (?,?,?,?,?)",
    ).run(
      sale.lastInsertRowid,
      product.id,
      quantity,
      Number(r.unitPrice || product.selling_price),
      product.purchase_price,
    );
    db.prepare("UPDATE products SET quantity=quantity-? WHERE id=?").run(
      quantity,
      product.id,
    );
    if (r.customerId && r.paymentMethod === "Credit")
      db.prepare(
        "UPDATE customers SET outstanding=outstanding+? WHERE id=? AND business_id=?",
      ).run(total, r.customerId, req.business.id);
    return Number(sale.lastInsertRowid);
  });
  res.status(201).json({ id: tx(), total });
});
app.get("/api/expenses", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT * FROM expenses WHERE business_id=? ORDER BY created_at DESC",
      )
      .all(req.business.id),
  ),
);
app.post("/api/expenses", requireAuth, (req, res) => {
  const r = req.body;
  const amount = Number(r.amount);
  if (!r.description || !amount || amount <= 0)
    return res
      .status(400)
      .json({ error: "Enter a description and valid amount" });
  const out = db
    .prepare(
      "INSERT INTO expenses (business_id,category,description,amount,payment_method) VALUES (?,?,?,?,?)",
    )
    .run(
      req.business.id,
      r.category || "General",
      r.description,
      amount,
      r.paymentMethod || "Cash",
    );
  res.status(201).json({ id: out.lastInsertRowid });
});

app.post("/api/voice/command", requireAuth, (req, res) => {
  const command = String(req.body.command || "").trim();
  if (!command)
    return res.status(400).json({ error: "Voice command is empty" });
  const lower = command.toLowerCase();
  let response =
    "I heard you, but I need a little more detail to perform that action.";
  const customer = db
    .prepare(
      "SELECT * FROM customers WHERE business_id=? AND lower(name) LIKE ? LIMIT 1",
    )
    .get(
      req.business.id,
      `%${(command.match(/(?:for|from|customer)\s+([a-z ]+)/i)?.[1] || "").trim().toLowerCase()}%`,
    );
  if (lower.includes("show") && lower.includes("low stock")) {
    const rows = db
      .prepare(
        "SELECT name,quantity FROM products WHERE business_id=? AND quantity<=low_stock_threshold",
      )
      .all(req.business.id);
    response = rows.length
      ? `There are ${rows.length} low stock products: ${rows.map((x) => `${x.name}, ${x.quantity} left`).join("; ")}.`
      : "No products are currently below their threshold.";
  } else if (lower.includes("today") && lower.includes("sales")) {
    const total = db
      .prepare(
        "SELECT COALESCE(SUM(total_amount),0) total FROM sales WHERE business_id=? AND date(created_at)=date('now','localtime')",
      )
      .get(req.business.id).total;
    response = `Today's sales are ${money(total)}.`;
  } else if (
    lower.includes("customer") &&
    (lower.includes("owe") || lower.includes("credit"))
  ) {
    response = customer
      ? `${customer.name} has ${money(customer.outstanding)} outstanding.`
      : "I could not match that customer name.";
  } else if (lower.includes("total products")) {
    const count = db
      .prepare("SELECT COUNT(*) total FROM products WHERE business_id=?")
      .get(req.business.id).total;
    response = `You have ${count} products in inventory.`;
  }
  db.prepare(
    "INSERT INTO voice_activity (business_id,command,response) VALUES (?,?,?)",
  ).run(req.business.id, command, response);
  res.json({ response, assistantName: req.business.assistant_name });
});
app.get("/api/voice/activity", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT * FROM voice_activity WHERE business_id=? ORDER BY created_at DESC LIMIT 10",
      )
      .all(req.business.id),
  ),
);

app.get("/api/settings", requireAuth, (req, res) =>
  res.json({
    business: req.business,
    settings: db
      .prepare("SELECT * FROM settings WHERE business_id=?")
      .get(req.business.id),
  }),
);
app.put("/api/settings/assistant", requireAuth, (req, res) => {
  const name = String(req.body.assistantName || "").trim();
  if (!name)
    return res.status(400).json({ error: "Assistant name is required" });
  db.prepare("UPDATE businesses SET assistant_name=? WHERE id=?").run(
    name,
    req.business.id,
  );
  res.json({ assistantName: name });
});
app.put("/api/settings/business", requireAuth, (req, res) => {
  db.prepare(
    "UPDATE businesses SET name=?,category=?,address=?,phone=?,currency=? WHERE id=?",
  ).run(
    req.body.name,
    req.body.category || "Retail",
    req.body.address || "",
    req.body.phone || "",
    req.body.currency || "INR",
    req.business.id,
  );
  res.json({ ok: true });
});

app.get("*", (req, res) =>
  res.sendFile(path.join(root, "frontend", "index.html")),
);
const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () =>
  console.log(`urVoice listening on http://0.0.0.0:${port}`),
);
