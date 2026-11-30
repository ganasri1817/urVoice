import "dotenv/config";
import express from "express";
import session from "express-session";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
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
const settingsColumns = new Set(
  db.prepare("PRAGMA table_info(settings)").all().map((column) => column.name),
);
for (const [name, definition] of [
  ["appearance", "TEXT NOT NULL DEFAULT 'light'"],
  ["default_low_stock_threshold", "INTEGER NOT NULL DEFAULT 5"],
]) {
  if (!settingsColumns.has(name))
    db.exec(`ALTER TABLE settings ADD COLUMN ${name} ${definition}`);
}
db.prepare("DELETE FROM app_sessions WHERE expires_at<=?").run(Date.now());

const sessionSecretPath = path.join(dataDir, ".session-secret");
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  try {
    sessionSecret = fs.readFileSync(sessionSecretPath, "utf8").trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    sessionSecret = randomBytes(32).toString("hex");
    fs.writeFileSync(sessionSecretPath, sessionSecret, {
      flag: "wx",
      mode: 0o600,
    });
  }
}

class SQLiteSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = db
        .prepare(
          "SELECT session_json FROM app_sessions WHERE sid=? AND expires_at>?",
        )
        .get(sid, Date.now());
      callback(null, row ? JSON.parse(row.session_json) : null);
    } catch (error) {
      callback(error);
    }
  }

  set(sid, sessionData, callback) {
    try {
      const expiry = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + Number(sessionData.cookie?.originalMaxAge || 86400000);
      db.prepare(
        `INSERT INTO app_sessions (sid,session_json,expires_at) VALUES (?,?,?)
         ON CONFLICT(sid) DO UPDATE SET session_json=excluded.session_json,expires_at=excluded.expires_at`,
      ).run(sid, JSON.stringify(sessionData), expiry);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, sessionData, callback) {
    try {
      const expiry = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + Number(sessionData.cookie?.originalMaxAge || 86400000);
      db.prepare(
        "UPDATE app_sessions SET session_json=?,expires_at=? WHERE sid=?",
      ).run(JSON.stringify(sessionData), expiry, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback) {
    try {
      db.prepare("DELETE FROM app_sessions WHERE sid=?").run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: sessionSecret,
    store: new SQLiteSessionStore(),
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
const logInventory = (businessId, productId, action, details) =>
  db.prepare(
    "INSERT INTO inventory_logs (business_id,product_id,action,details) VALUES (?,?,?,?)",
  ).run(businessId, productId, action, details);
const addNotification = (businessId, type, message) =>
  db.prepare(
    "INSERT INTO notifications (business_id,type,message) VALUES (?,?,?)",
  ).run(businessId, type, message);
const preferenceEnabled = (businessId, setting) =>
  Boolean(
    db
      .prepare(`SELECT ${setting} enabled FROM settings WHERE business_id=?`)
      .get(businessId)?.enabled,
  );
const adjustStock = (businessId, product, delta) => {
  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE products SET quantity=quantity+? WHERE id=? AND business_id=?",
    ).run(delta, product.id, businessId);
    logInventory(
      businessId,
      product.id,
      delta > 0 ? "Stock increased" : "Stock decreased",
      `${product.name}: ${product.quantity} → ${product.quantity + delta}`,
    );
    if (
      product.quantity > product.low_stock_threshold &&
      product.quantity + delta <= product.low_stock_threshold &&
      preferenceEnabled(businessId, "low_stock_alerts")
    )
      addNotification(
        businessId,
        "low-stock",
        `${product.name} is low on stock (${product.quantity + delta} left).`,
      );
  });
  tx();
  return product.quantity + delta;
};
const recordPayment = (businessId, customerId, amount) =>
  db.transaction(() => {
    const result = db
      .prepare(
        "INSERT INTO payments (business_id,customer_id,amount) VALUES (?,?,?)",
      )
      .run(businessId, customerId, amount);
    db.prepare(
      "UPDATE customers SET outstanding=MAX(0,outstanding-?) WHERE id=? AND business_id=?",
    ).run(amount, customerId, businessId);
    const customer = db
      .prepare("SELECT name,outstanding FROM customers WHERE id=? AND business_id=?")
      .get(customerId, businessId);
    if (
      customer?.outstanding === 0 &&
      preferenceEnabled(businessId, "customer_alerts")
    )
      addNotification(
        businessId,
        "customer-credit",
        `${customer.name}'s credit balance has been cleared.`,
      );
    return Number(result.lastInsertRowid);
  })();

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
  if (
    !String(ownerName || "").trim() ||
    !String(businessName || "").trim() ||
    !String(username || "").trim() ||
    !password
  )
    return res.status(400).json({ error: "Complete all required fields" });
  if (password !== confirmPassword)
    return res.status(400).json({ error: "Passwords do not match" });
  if (password.length < 8)
    return res
      .status(400)
      .json({ error: "Password must be at least 8 characters" });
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
      "SELECT COALESCE(SUM(total_amount),0) total FROM sales WHERE business_id=? AND date(created_at,'localtime')=date('now','localtime')",
    )
    .get(id).total;
  const expenses = db
    .prepare(
      "SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE business_id=? AND date(created_at,'localtime')=date('now','localtime')",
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
      "SELECT date(created_at,'localtime') day, COALESCE(SUM(total_amount),0) value FROM sales WHERE business_id=? AND date(created_at,'localtime')>=date('now','-6 days','localtime') GROUP BY day",
    )
    .all(req.business.id);
  const dates = Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - i));
    return date;
  });
  const values = dates.map((date) => {
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return rows.find((row) => row.day === key)?.value || 0;
  });
  res.json({
    labels: dates.map((date) =>
      date.toLocaleDateString("en-IN", { weekday: "short" }),
    ),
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
        `SELECT s.created_at date,'Sale' type,s.total_amount amount,
          COALESCE(c.name,'Walk-in') || ' · ' || COALESCE(
            (SELECT group_concat(p.name,', ') FROM sale_items si
             JOIN products p ON p.id=si.product_id WHERE si.sale_id=s.id),
            'Sale'
          ) description
        FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.business_id=?
        UNION ALL
        SELECT created_at date,'Expense' type,amount,description FROM expenses WHERE business_id=?
        UNION ALL
        SELECT p.created_at date,'Repayment' type,p.amount,'Payment from ' || c.name
        FROM payments p JOIN customers c ON c.id=p.customer_id WHERE p.business_id=?
        ORDER BY date DESC LIMIT 8`,
      )
      .all(req.business.id, req.business.id, req.business.id),
  ),
);

app.get("/api/customers", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        `SELECT c.*,
          (SELECT MAX(p.created_at) FROM payments p WHERE p.customer_id=c.id) last_payment,
          (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.customer_id=c.id AND date(p.created_at,'localtime')>=date('now','start of month','localtime')) collected_this_month
        FROM customers c WHERE c.business_id=? ORDER BY c.name`,
      )
      .all(req.business.id),
  ),
);
app.post("/api/customers", requireAuth, (req, res) => {
  const r = req.body;
  const creditLimit = Number(r.creditLimit || 0);
  const outstanding = Number(r.outstanding || 0);
  if (!String(r.name || "").trim())
    return res.status(400).json({ error: "Customer name is required" });
  if (
    !Number.isFinite(creditLimit) ||
    creditLimit < 0 ||
    !Number.isFinite(outstanding) ||
    outstanding < 0
  )
    return res.status(400).json({ error: "Enter valid customer balances" });
  const result = db
    .prepare(
      "INSERT INTO customers (business_id,name,phone,address,credit_limit,outstanding) VALUES (?,?,?,?,?,?)",
    )
    .run(
      req.business.id,
      String(r.name).trim(),
      r.phone || "",
      r.address || "",
      creditLimit,
      outstanding,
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
  const creditLimit = Number(r.creditLimit || 0);
  if (!String(r.name || "").trim())
    return res.status(400).json({ error: "Customer name is required" });
  if (!Number.isFinite(creditLimit) || creditLimit < 0)
    return res.status(400).json({ error: "Enter a valid credit limit" });
  const out = db
    .prepare(
      "UPDATE customers SET name=?,phone=?,address=?,credit_limit=? WHERE id=? AND business_id=?",
    )
    .run(
      String(r.name).trim(),
      r.phone || "",
      r.address || "",
      creditLimit,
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
  if (!out.changes)
    return res.status(404).json({ error: "Customer not found" });
  res.json({ ok: true });
});
app.post("/api/customers/:id/payments", requireAuth, (req, res) => {
  const amount = Number(req.body.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    return res.status(400).json({ error: "Enter a valid payment" });
  const customer = db
    .prepare("SELECT * FROM customers WHERE id=? AND business_id=?")
    .get(req.params.id, req.business.id);
  if (!customer)
    return res.status(404).json({ error: "Customer not found" });
  if (amount > customer.outstanding)
    return res
      .status(400)
      .json({ error: "Payment exceeds the customer's outstanding balance" });
  const paymentId = recordPayment(
    req.business.id,
    customer.id,
    amount,
  );
  res.status(201).json({ ok: true, id: paymentId });
});
app.get("/api/customers/:id/payments", requireAuth, (req, res) => {
  const customer = db
    .prepare("SELECT id FROM customers WHERE id=? AND business_id=?")
    .get(req.params.id, req.business.id);
  if (!customer)
    return res.status(404).json({ error: "Customer not found" });
  res.json(
    db
      .prepare(
        "SELECT id,amount,created_at FROM payments WHERE business_id=? AND customer_id=? ORDER BY created_at DESC",
      )
      .all(req.business.id, customer.id),
  );
});
app.get("/api/payments", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        `SELECT p.id,p.amount,p.created_at,c.name customer_name
        FROM payments p JOIN customers c ON c.id=p.customer_id
        WHERE p.business_id=? ORDER BY p.created_at DESC,p.id DESC LIMIT 10`,
      )
      .all(req.business.id),
  ),
);

app.get("/api/products", requireAuth, (req, res) =>
  res.json(
    db
      .prepare("SELECT * FROM products WHERE business_id=? ORDER BY name")
      .all(req.business.id),
  ),
);
app.post("/api/products", requireAuth, (req, res) => {
  const r = req.body;
  if (!String(r.name || "").trim())
    return res.status(400).json({ error: "Product name is required" });
  const quantity = Number(r.quantity || 0);
  const price = Number(r.sellingPrice || 0);
  const purchasePrice = Number(r.purchasePrice || 0);
  const threshold = Number(
    r.threshold ??
      db
        .prepare(
          "SELECT default_low_stock_threshold FROM settings WHERE business_id=?",
        )
        .get(req.business.id)?.default_low_stock_threshold ??
      5,
  );
  if (
    !Number.isInteger(quantity) ||
    quantity < 0 ||
    !Number.isFinite(price) ||
    price < 0 ||
    !Number.isFinite(purchasePrice) ||
    purchasePrice < 0 ||
    !Number.isInteger(threshold) ||
    threshold < 0
  )
    return res.status(400).json({ error: "Enter a valid price and stock quantity" });
  const create = db.transaction(() => {
    const out = db
      .prepare(
        "INSERT INTO products (business_id,name,category,description,selling_price,purchase_price,quantity,low_stock_threshold) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(
        req.business.id,
        String(r.name).trim(),
        r.category || "Others",
        r.description || "",
        price,
        purchasePrice,
        quantity,
        threshold,
      );
    logInventory(
      req.business.id,
      out.lastInsertRowid,
      "Added product",
      `Added ${String(r.name).trim()} (${quantity} in stock)`,
    );
    if (
      quantity <= threshold &&
      preferenceEnabled(req.business.id, "low_stock_alerts")
    )
      addNotification(
        req.business.id,
        "low-stock",
        `${String(r.name).trim()} is low on stock (${quantity} left).`,
      );
    return Number(out.lastInsertRowid);
  });
  res.status(201).json({ id: create() });
});
app.put("/api/products/:id", requireAuth, (req, res) => {
  const r = req.body;
  const quantity = Number(r.quantity);
  const price = Number(r.sellingPrice);
  const purchasePrice = Number(r.purchasePrice || 0);
  const threshold = Number(r.threshold ?? 5);
  if (
    !String(r.name || "").trim() ||
    !Number.isInteger(quantity) ||
    quantity < 0 ||
    !Number.isFinite(price) ||
    price < 0 ||
    !Number.isFinite(purchasePrice) ||
    purchasePrice < 0 ||
    !Number.isInteger(threshold) ||
    threshold < 0
  )
    return res.status(400).json({ error: "Enter valid product details" });
  const previous = db
    .prepare("SELECT * FROM products WHERE id=? AND business_id=?")
    .get(req.params.id, req.business.id);
  if (!previous) return res.status(404).json({ error: "Product not found" });
  const changes = [];
  if (previous.quantity !== quantity)
    changes.push(`stock ${previous.quantity} → ${quantity}`);
  if (previous.selling_price !== price)
    changes.push(`price ${money(previous.selling_price)} → ${money(price)}`);
  const update = db.transaction(() => {
    const out = db
      .prepare(
        "UPDATE products SET name=?,category=?,description=?,selling_price=?,purchase_price=?,quantity=?,low_stock_threshold=? WHERE id=? AND business_id=?",
      )
      .run(
        String(r.name).trim(),
        r.category || "Others",
        r.description || "",
        price,
        purchasePrice,
        quantity,
        threshold,
        req.params.id,
        req.business.id,
      );
    if (!out.changes) return false;
    logInventory(
      req.business.id,
      previous.id,
      "Updated product",
      changes.length
        ? `${previous.name}: ${changes.join(", ")}`
        : `${previous.name}: product details updated`,
    );
    if (
      previous.quantity > threshold &&
      quantity <= threshold &&
      preferenceEnabled(req.business.id, "low_stock_alerts")
    )
      addNotification(
        req.business.id,
        "low-stock",
        `${String(r.name).trim()} is low on stock (${quantity} left).`,
      );
    return true;
  });
  if (!update()) return res.status(404).json({ error: "Product not found" });
  res.json({ ok: true });
});
app.delete("/api/products/:id", requireAuth, (req, res) => {
  const product = db
    .prepare("SELECT * FROM products WHERE id=? AND business_id=?")
    .get(req.params.id, req.business.id);
  if (!product) return res.status(404).json({ error: "Product not found" });
  const hasSales = db
    .prepare(
      "SELECT 1 FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=? AND s.business_id=? LIMIT 1",
    )
    .get(product.id, req.business.id);
  if (hasSales)
    return res.status(409).json({
      error: "This product has recorded sales and cannot be deleted. Set its stock to zero instead.",
    });
  const tx = db.transaction(() => {
    logInventory(
      req.business.id,
      null,
      "Deleted product",
      `Removed ${product.name} (${product.quantity} units)`,
    );
    return db
      .prepare("DELETE FROM products WHERE id=? AND business_id=?")
      .run(req.params.id, req.business.id);
  });
  const out = tx();
  res.json({ ok: Boolean(out.changes) });
});
app.post("/api/products/:id/stock", requireAuth, (req, res) => {
  const delta = Number(req.body.delta);
  const product = db
    .prepare("SELECT * FROM products WHERE id=? AND business_id=?")
    .get(req.params.id, req.business.id);
  if (!product) return res.status(404).json({ error: "Product not found" });
  if (!Number.isInteger(delta) || delta === 0)
    return res.status(400).json({ error: "Enter a non-zero whole number" });
  if (product.quantity + delta < 0)
    return res.status(400).json({ error: "Stock cannot become negative" });
  const quantity = adjustStock(req.business.id, product, delta);
  res.json({ ok: true, quantity });
});
app.get("/api/inventory/logs", requireAuth, (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT id,action,details,created_at FROM inventory_logs WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 20",
      )
      .all(req.business.id),
  ),
);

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
  const quantity = Number(r.quantity || 0);
  if (!Number.isInteger(quantity) || quantity <= 0)
    return res
      .status(400)
      .json({ error: "Select a valid product and quantity" });
  const product = db
    .prepare("SELECT * FROM products WHERE id=? AND business_id=?")
    .get(r.productId, req.business.id);
  if (!product) return res.status(404).json({ error: "Product not found" });
  if (product.quantity < quantity)
    return res.status(400).json({ error: `Only ${product.quantity} units are available` });
  const unitPrice = r.unitPrice === undefined || r.unitPrice === ""
    ? product.selling_price
    : Number(r.unitPrice);
  if (!Number.isFinite(unitPrice) || unitPrice < 0)
    return res.status(400).json({ error: "Enter a valid sale price" });
  let customerId = r.customerId ? Number(r.customerId) : null;
  if (customerId) {
    const customer = db
      .prepare("SELECT id FROM customers WHERE id=? AND business_id=?")
      .get(customerId, req.business.id);
    if (!customer)
      return res.status(400).json({ error: "Select a valid customer" });
  } else {
    customerId = null;
  }
  if (r.paymentMethod === "Credit" && !customerId)
    return res.status(400).json({ error: "Select a customer for a credit sale" });
  const total = unitPrice * quantity;
  const tx = db.transaction(() => {
    const sale = db
      .prepare(
        "INSERT INTO sales (business_id,customer_id,total_amount,cost_amount,payment_method,channel) VALUES (?,?,?,?,?,?)",
      )
      .run(
        req.business.id,
        customerId,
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
      unitPrice,
      product.purchase_price,
    );
    db.prepare("UPDATE products SET quantity=quantity-? WHERE id=? AND business_id=?").run(
      quantity,
      product.id,
      req.business.id,
    );
    if (customerId && r.paymentMethod === "Credit")
      db.prepare(
        "UPDATE customers SET outstanding=outstanding+? WHERE id=? AND business_id=?",
      ).run(total, customerId, req.business.id);
    if (customerId && r.paymentMethod === "Credit" && preferenceEnabled(req.business.id, "customer_alerts"))
      addNotification(
        req.business.id,
        "customer-credit",
        `Credit sale of ${money(total)} added to ${db.prepare("SELECT name FROM customers WHERE id=? AND business_id=?").get(customerId, req.business.id).name}'s balance.`,
      );
    logInventory(
      req.business.id,
      product.id,
      "Sale recorded",
      `${quantity} × ${product.name}; ${product.quantity} → ${product.quantity - quantity} in stock`,
    );
    if (
      product.quantity > product.low_stock_threshold &&
      product.quantity - quantity <= product.low_stock_threshold &&
      preferenceEnabled(req.business.id, "low_stock_alerts")
    )
      addNotification(
        req.business.id,
        "low-stock",
        `${product.name} is low on stock (${product.quantity - quantity} left).`,
      );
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
  const description = String(r.description || "").trim();
  if (!description || !Number.isFinite(amount) || amount <= 0)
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
      description,
      amount,
      r.paymentMethod || "Cash",
    );
  res.status(201).json({ id: out.lastInsertRowid });
});
app.get("/api/reports", requireAuth, (req, res) => {
  const periods = {
    daily: "date(created_at,'localtime')=date('now','localtime')",
    weekly: "date(created_at,'localtime')>=date('now','-6 days','localtime')",
    monthly: "strftime('%Y-%m',created_at,'localtime')=strftime('%Y-%m','now','localtime')",
    yearly: "strftime('%Y',created_at,'localtime')=strftime('%Y','now','localtime')",
  };
  const period = periods[req.query.period] ? req.query.period : "monthly";
  const sales = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount),0) total,COALESCE(SUM(cost_amount),0) cost FROM sales WHERE business_id=? AND ${periods[period]}`,
    )
    .get(req.business.id);
  const expenses = db
    .prepare(
      `SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE business_id=? AND ${periods[period]}`,
    )
    .get(req.business.id).total;
  const chart = db
    .prepare(
      `SELECT date(created_at,'localtime') day,COALESCE(SUM(total_amount),0) sales FROM sales WHERE business_id=? AND date(created_at,'localtime')>=date('now','-6 days','localtime') GROUP BY day`,
    )
    .all(req.business.id);
  const expenseChart = db
    .prepare(
      `SELECT date(created_at,'localtime') day,COALESCE(SUM(amount),0) expenses FROM expenses WHERE business_id=? AND date(created_at,'localtime')>=date('now','-6 days','localtime') GROUP BY day`,
    )
    .all(req.business.id);
  const labels = Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - i));
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return {
      label: date.toLocaleDateString("en-IN", { weekday: "short" }),
      sales: chart.find((row) => row.day === key)?.sales || 0,
      expenses: expenseChart.find((row) => row.day === key)?.expenses || 0,
    };
  });
  res.json({
    period,
    sales: sales.total,
    expenses,
    profit: sales.total - sales.cost - expenses,
    chart: labels,
  });
});
app.get("/api/activity", requireAuth, (req, res) => {
  const businessId = req.business.id;
  const rows = db
    .prepare(
      `SELECT action type,details,created_at FROM inventory_logs WHERE business_id=?
       UNION ALL SELECT 'Sale recorded' type,'Sale of ' || total_amount || ' recorded' details,created_at FROM sales WHERE business_id=?
       UNION ALL SELECT 'Expense recorded' type,description || ' · ' || amount details,created_at FROM expenses WHERE business_id=?
       ORDER BY created_at DESC LIMIT 12`,
    )
    .all(businessId, businessId, businessId);
  res.json(rows);
});
app.get("/api/notifications", requireAuth, (req, res) => {
  const businessId = req.business.id;
  const items = db
    .prepare(
      "SELECT id,type,message,read_at,created_at FROM notifications WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 20",
    )
    .all(businessId);
  const unreadCount = db
    .prepare(
      "SELECT COUNT(*) count FROM notifications WHERE business_id=? AND read_at IS NULL",
    )
    .get(businessId).count;
  res.json({ items, unreadCount });
});
app.post("/api/notifications/read-all", requireAuth, (req, res) => {
  const result = db
    .prepare(
      "UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE business_id=? AND read_at IS NULL",
    )
    .run(req.business.id);
  res.json({ updated: result.changes });
});
app.put("/api/notifications/:id/read", requireAuth, (req, res) => {
  const result = db
    .prepare(
      "UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND business_id=?",
    )
    .run(req.params.id, req.business.id);
  if (!result.changes)
    return res.status(404).json({ error: "Notification not found" });
  res.json({ ok: true });
});

app.post("/api/voice/command", requireAuth, (req, res) => {
  const command = String(req.body.command || "").trim();
  if (!command)
    return res.status(400).json({ error: "Voice command is empty" });
  const lower = command.toLowerCase();
  let response =
    "I heard you, but I need a little more detail to perform that action.";
  const customer = db
    .prepare("SELECT * FROM customers WHERE business_id=?")
    .all(req.business.id)
    .find((row) => lower.includes(row.name.toLowerCase()));
  const restock = command.match(/^restock\s+(.+)\s+by\s+(\d+)$/i);
  const repayment = command.match(
    /^(?:record\s+)?payment(?:\s+of)?\s+(\d+(?:\.\d{1,2})?)\s+(?:for|from)\s+(.+)$/i,
  );
  if (restock) {
    const product = db
      .prepare("SELECT * FROM products WHERE business_id=?")
      .all(req.business.id)
      .find((row) => row.name.toLowerCase() === restock[1].trim().toLowerCase());
    const amount = Number(restock[2]);
    if (!product) {
      response = "I could not match that product name.";
    } else if (!Number.isSafeInteger(amount) || amount <= 0) {
      response = "Restock quantity must be a positive whole number.";
    } else {
      const quantity = adjustStock(req.business.id, product, amount);
      response = `${product.name} restocked. There are now ${quantity} units in stock.`;
    }
  } else if (repayment) {
    const target = repayment[2].trim().toLowerCase();
    const matchedCustomer = db
      .prepare("SELECT * FROM customers WHERE business_id=?")
      .all(req.business.id)
      .find((row) => row.name.toLowerCase() === target);
    const amount = Number(repayment[1]);
    if (!matchedCustomer) {
      response = "I could not match that customer name.";
    } else if (amount <= 0 || amount > matchedCustomer.outstanding) {
      response = `${matchedCustomer.name}'s outstanding balance is ${money(matchedCustomer.outstanding)}. I did not record that payment.`;
    } else {
      recordPayment(req.business.id, matchedCustomer.id, amount);
      response = `Recorded ${money(amount)} for ${matchedCustomer.name}. Their balance is now ${money(matchedCustomer.outstanding - amount)}.`;
    }
  } else if (lower.includes("show") && lower.includes("low stock")) {
    const rows = db
      .prepare(
        "SELECT name,quantity FROM products WHERE business_id=? AND quantity<=low_stock_threshold",
      )
      .all(req.business.id);
    response = rows.length
      ? `There are ${rows.length} low stock products: ${rows.map((x) => `${x.name}, ${x.quantity} left`).join("; ")}.`
      : "No products are currently below their threshold.";
  } else if (
    lower.includes("today") &&
    (lower.includes("sales") || lower.includes("sale"))
  ) {
    const total = db
      .prepare(
        "SELECT COALESCE(SUM(total_amount),0) total FROM sales WHERE business_id=? AND date(created_at,'localtime')=date('now','localtime')",
      )
      .get(req.business.id).total;
    response = `Today's sales are ${money(total)}.`;
  } else if (lower.includes("today") && lower.includes("expense")) {
    const total = db
      .prepare(
        "SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE business_id=? AND date(created_at,'localtime')=date('now','localtime')",
      )
      .get(req.business.id).total;
    response = `Today's expenses are ${money(total)}.`;
  } else if (
    customer &&
    (lower.includes("owe") || lower.includes("credit") || lower.includes("outstanding"))
  ) {
    response = `${customer.name} has ${money(customer.outstanding)} outstanding.`;
  } else if (lower.includes("credit") || lower.includes("outstanding")) {
    const total = db
      .prepare(
        "SELECT COALESCE(SUM(outstanding),0) total FROM customers WHERE business_id=?",
      )
      .get(req.business.id).total;
    response = `Customer credit outstanding is ${money(total)}.`;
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
  const name = String(req.body.name || "").trim();
  if (!name)
    return res.status(400).json({ error: "Business name is required" });
  db.prepare(
    "UPDATE businesses SET name=?,category=?,address=?,phone=?,currency=? WHERE id=?",
  ).run(
    name,
    req.body.category || "Retail",
    req.body.address || "",
    req.body.phone || "",
    req.body.currency || "INR",
    req.business.id,
  );
  res.json({ ok: true });
});
app.put("/api/settings/preferences", requireAuth, (req, res) => {
  const {
    assistantLanguage,
    voiceOutput,
    speechSpeed,
    lowStockAlerts,
    customerAlerts,
    appearance,
    defaultLowStockThreshold,
  } = req.body;
  const speed = Number(speechSpeed);
  const threshold = Number(defaultLowStockThreshold);
  if (!["en-IN", "ta-IN", "hi-IN"].includes(assistantLanguage))
    return res.status(400).json({ error: "Choose a supported voice language" });
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2)
    return res.status(400).json({ error: "Speech speed must be from 0.5 to 2" });
  if (!Number.isInteger(threshold) || threshold < 0)
    return res.status(400).json({ error: "Stock threshold must be a whole number" });
  if (!["light", "dark", "system"].includes(appearance))
    return res.status(400).json({ error: "Choose a valid appearance" });
  db.prepare(
    `UPDATE settings SET assistant_language=?,voice_output=?,speech_speed=?,
     low_stock_alerts=?,customer_alerts=?,appearance=?,default_low_stock_threshold=?
     WHERE business_id=?`,
  ).run(
    assistantLanguage,
    voiceOutput ? 1 : 0,
    speed,
    lowStockAlerts ? 1 : 0,
    customerAlerts ? 1 : 0,
    appearance,
    threshold,
    req.business.id,
  );
  res.json({ ok: true });
});
app.put("/api/settings/profile", requireAuth, (req, res) => {
  const ownerName = String(req.body.ownerName || "").trim();
  if (!ownerName)
    return res.status(400).json({ error: "Owner name is required" });
  db.prepare("UPDATE users SET owner_name=? WHERE id=?").run(
    ownerName,
    req.session.userId,
  );
  res.json({ user: safeUser(req.session.userId) });
});
app.put("/api/settings/password", requireAuth, (req, res) => {
  const currentPassword = String(req.body.currentPassword || "");
  const newPassword = String(req.body.newPassword || "");
  const user = db
    .prepare("SELECT password_hash FROM users WHERE id=?")
    .get(req.session.userId);
  if (!bcrypt.compareSync(currentPassword, user.password_hash))
    return res.status(400).json({ error: "Current password is incorrect" });
  if (newPassword.length < 8)
    return res.status(400).json({ error: "New password must be at least 8 characters" });
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(
    bcrypt.hashSync(newPassword, 10),
    req.session.userId,
  );
  res.json({ ok: true });
});
app.get("/api/export", requireAuth, (req, res) => {
  const businessId = req.business.id;
  res.json({
    exportedAt: new Date().toISOString(),
    business: req.business,
    customers: db.prepare("SELECT * FROM customers WHERE business_id=?").all(businessId),
    payments: db.prepare("SELECT * FROM payments WHERE business_id=?").all(businessId),
    products: db.prepare("SELECT * FROM products WHERE business_id=?").all(businessId),
    sales: db.prepare("SELECT * FROM sales WHERE business_id=?").all(businessId),
    saleItems: db.prepare(
      "SELECT si.* FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=?",
    ).all(businessId),
    expenses: db.prepare("SELECT * FROM expenses WHERE business_id=?").all(businessId),
    inventoryLogs: db.prepare("SELECT * FROM inventory_logs WHERE business_id=?").all(businessId),
    voiceActivity: db.prepare("SELECT * FROM voice_activity WHERE business_id=?").all(businessId),
    notifications: db.prepare("SELECT * FROM notifications WHERE business_id=?").all(businessId),
    settings: db.prepare("SELECT * FROM settings WHERE business_id=?").get(businessId),
  });
});
app.get("/api/reports/export.csv", requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT created_at date,'Sale' type,total_amount amount,payment_method method FROM sales WHERE business_id=?
       UNION ALL SELECT created_at,'Expense',amount,payment_method FROM expenses WHERE business_id=?
       UNION ALL SELECT p.created_at,'Repayment',p.amount,'Credit' FROM payments p WHERE p.business_id=?
       ORDER BY date DESC`,
    )
    .all(req.business.id, req.business.id, req.business.id);
  const quoteCsv = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [
    ["Date", "Type", "Amount (INR)", "Payment method"],
    ...rows.map((row) => [row.date, row.type, row.amount, row.method]),
  ]
    .map((row) => row.map(quoteCsv).join(","))
    .join("\r\n");
  res.type("text/csv").attachment("urvoice-transactions.csv").send(csv);
});

app.get("*", (req, res) =>
  res.sendFile(path.join(root, "frontend", "index.html")),
);
const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () =>
  console.log(`urVoice listening on http://0.0.0.0:${port}`),
);
