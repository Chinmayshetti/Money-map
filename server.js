import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import morgan from 'morgan';
import cron from 'node-cron';
import { format } from 'date-fns';

import { run, get, all } from './db.js';
import { hashPassword, verifyPassword, generateToken, authRequired } from './auth.js';
import { sendSummaryEmail, renderSummaryHtml } from './email.js';

dotenv.config();

const app = express();

app.use(cors({ origin: process.env.CORS_ORIGIN || '*'}));
app.use(express.json());
app.use(morgan('dev'));

// Serve static files (the HTML files in project root)
app.use(express.static('.'));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Helpers
function todayStr() {
  return format(new Date(), 'yyyy-MM-dd');
}

function normalizeDate(input) {
  if (!input) return todayStr();
  return String(input).slice(0, 10);
}

// Auth
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) return res.status(400).json({ error: 'name, email, password are required' });

    const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const password_hash = await hashPassword(password);
    const result = await run('INSERT INTO users(name, email, password_hash) VALUES(?, ?, ?)', [name, email, password_hash]);
    const userId = result.lastID;

    const token = generateToken({ id: userId, email });
    res.json({ token, user: { id: userId, name, email } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and password are required' });

    const user = await get('SELECT id, email, password_hash, name FROM users WHERE email = ?', [email]);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    const token = generateToken({ id: user.id, email: user.email });
    res.json({ token, user: { id: user.id, email: user.email, name: user.name } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/me', authRequired, async (req, res) => {
  res.json({ user: { id: req.user.id, email: req.user.email } });
});

// Parties
app.get('/api/parties', authRequired, async (req, res) => {
  try {
    const rows = await all('SELECT id, name, contact FROM parties WHERE user_id = ? ORDER BY name', [req.user.id]);
    res.json({ data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch parties' });
  }
});

app.post('/api/parties', authRequired, async (req, res) => {
  try {
    const { name, contact } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name is required' });
    const result = await run('INSERT INTO parties(user_id, name, contact) VALUES(?, ?, ?)', [req.user.id, name, contact || null]);
    res.json({ id: result.lastID, name, contact: contact || null });
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: 'Party already exists' });
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to create party' });
  }
});

app.put('/api/parties/:id', authRequired, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, contact } = req.body || {};
    await run('UPDATE parties SET name = COALESCE(?, name), contact = COALESCE(?, contact) WHERE id = ? AND user_id = ?', [name || null, contact || null, id, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update party' });
  }
});

app.delete('/api/parties/:id', authRequired, async (req, res) => {
  try {
    const { id } = req.params;
    await run('DELETE FROM parties WHERE id = ? AND user_id = ?', [id, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete party' });
  }
});

// Sales
app.post('/api/sales', authRequired, async (req, res) => {
  try {
    const { date, amount, description, partyId } = req.body || {};
    if (amount == null || isNaN(Number(amount))) return res.status(400).json({ error: 'amount is required' });
    const d = normalizeDate(date);
    const result = await run(
      'INSERT INTO sales(user_id, party_id, date, amount, description) VALUES(?, ?, ?, ?, ?)',
      [req.user.id, partyId || null, d, Number(amount), description || null]
    );
    res.json({ id: result.lastID });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add sale' });
  }
});

app.get('/api/sales', authRequired, async (req, res) => {
  try {
    const { from, to } = req.query;
    const f = normalizeDate(from);
    const t = normalizeDate(to || from);
    const rows = await all(
      'SELECT s.id, s.date, s.amount, s.description, p.name as partyName FROM sales s LEFT JOIN parties p ON p.id = s.party_id WHERE s.user_id = ? AND s.date BETWEEN ? AND ? ORDER BY s.date DESC, s.id DESC',
      [req.user.id, f, t]
    );
    res.json({ data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch sales' });
  }
});

// Expenses
app.post('/api/expenses', authRequired, async (req, res) => {
  try {
    const { date, amount, category, description } = req.body || {};
    if (amount == null || isNaN(Number(amount))) return res.status(400).json({ error: 'amount is required' });
    const d = normalizeDate(date);
    const result = await run(
      'INSERT INTO expenses(user_id, date, amount, category, description) VALUES(?, ?, ?, ?, ?)',
      [req.user.id, d, Number(amount), category || null, description || null]
    );
    res.json({ id: result.lastID });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add expense' });
  }
});

app.get('/api/expenses', authRequired, async (req, res) => {
  try {
    const { from, to } = req.query;
    const f = normalizeDate(from);
    const t = normalizeDate(to || from);
    const rows = await all(
      'SELECT id, date, amount, category, description FROM expenses WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC',
      [req.user.id, f, t]
    );
    res.json({ data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch expenses' });
  }
});

// Purchases
app.post('/api/purchases', authRequired, async (req, res) => {
  try {
    const { date, amount, description, partyId } = req.body || {};
    if (!partyId) return res.status(400).json({ error: 'partyId is required' });
    if (amount == null || isNaN(Number(amount))) return res.status(400).json({ error: 'amount is required' });
    const d = normalizeDate(date);
    const result = await run(
      'INSERT INTO purchases(user_id, party_id, date, amount, description) VALUES(?, ?, ?, ?, ?)',
      [req.user.id, partyId, d, Number(amount), description || null]
    );
    res.json({ id: result.lastID });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add purchase' });
  }
});

app.get('/api/purchases', authRequired, async (req, res) => {
  try {
    const { from, to } = req.query;
    const f = normalizeDate(from);
    const t = normalizeDate(to || from);
    const rows = await all(
      'SELECT pr.id, pr.date, pr.amount, pr.description, p.name as partyName FROM purchases pr LEFT JOIN parties p ON p.id = pr.party_id WHERE pr.user_id = ? AND pr.date BETWEEN ? AND ? ORDER BY pr.date DESC, pr.id DESC',
      [req.user.id, f, t]
    );
    res.json({ data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch purchases' });
  }
});

// Summary & Profit
async function computeSummaryForUser(userId, fromDate, toDate) {
  const [{ totalSales } = { totalSales: 0 }] = await all(
    'SELECT COALESCE(SUM(amount), 0) as totalSales FROM sales WHERE user_id = ? AND date BETWEEN ? AND ?',
    [userId, fromDate, toDate]
  );
  const [{ totalExpenses } = { totalExpenses: 0 }] = await all(
    'SELECT COALESCE(SUM(amount), 0) as totalExpenses FROM expenses WHERE user_id = ? AND date BETWEEN ? AND ?',
    [userId, fromDate, toDate]
  );
  const [{ totalPurchases } = { totalPurchases: 0 }] = await all(
    'SELECT COALESCE(SUM(amount), 0) as totalPurchases FROM purchases WHERE user_id = ? AND date BETWEEN ? AND ?',
    [userId, fromDate, toDate]
  );

  const sales = Number(totalSales || 0);
  const expenses = Number(totalExpenses || 0);
  const purchases = Number(totalPurchases || 0);
  const profit = sales - expenses - purchases;

  return { sales, expenses, purchases, profit };
}

app.get('/api/summary', authRequired, async (req, res) => {
  try {
    const { from, to } = req.query;
    const f = normalizeDate(from || todayStr());
    const t = normalizeDate(to || f);
    const summary = await computeSummaryForUser(req.user.id, f, t);
    res.json({ from: f, to: t, ...summary });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to compute summary' });
  }
});

// Email summary
app.post('/api/email/summary', authRequired, async (req, res) => {
  try {
    const { to, from, to: toDate } = req.body || {};
    if (!to) return res.status(400).json({ error: 'to email is required' });
    const f = normalizeDate(from || todayStr());
    const t = normalizeDate(toDate || f);
    const summary = await computeSummaryForUser(req.user.id, f, t);
    const html = renderSummaryHtml({ fromDate: f, toDate: t, ...summary });
    await sendSummaryEmail({ to, subject: `Shop Summary ${f} to ${t}`, html, text: `Sales: ${summary.sales}, Purchases: ${summary.purchases}, Expenses: ${summary.expenses}, Profit: ${summary.profit}` });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to send email' });
  }
});

// Daily scheduled email (optional)
const dailyTime = process.env.DAILY_SUMMARY_TIME; // e.g. "18:00"
const adminEmail = process.env.ADMIN_EMAIL;
if (dailyTime && adminEmail) {
  const [hour, minute] = dailyTime.split(':');
  const cronExpr = `${minute} ${hour} * * *`;
  cron.schedule(cronExpr, async () => {
    try {
      // For scheduled email, aggregate across all users for today
      const today = todayStr();
      const [{ sales = 0 } = {}] = await all('SELECT COALESCE(SUM(amount), 0) as sales FROM sales WHERE date = ?', [today]);
      const [{ expenses = 0 } = {}] = await all('SELECT COALESCE(SUM(amount), 0) as expenses FROM expenses WHERE date = ?', [today]);
      const [{ purchases = 0 } = {}] = await all('SELECT COALESCE(SUM(amount), 0) as purchases FROM purchases WHERE date = ?', [today]);
      const profit = Number(sales) - Number(expenses) - Number(purchases);
      const html = renderSummaryHtml({ fromDate: today, toDate: today, sales: Number(sales), expenses: Number(expenses), purchases: Number(purchases), profit });
      await sendSummaryEmail({ to: adminEmail, subject: `Shop Daily Summary ${today}` , html, text: `Sales: ${sales}, Purchases: ${purchases}, Expenses: ${expenses}, Profit: ${profit}` });
      console.log('Daily summary email sent');
    } catch (err) {
      console.error('Failed to send daily summary email', err);
    }
  });
  console.log(`Daily summary email scheduled at ${dailyTime}`);
}

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(`Server listening at http://${HOST}:${PORT}`);
});
