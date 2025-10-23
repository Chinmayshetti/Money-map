require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');

const { init, run, get, all } = require('./db');
const { registerUser, loginUser, authMiddleware } = require('./auth');
const { sendSummaryEmail } = require('./email');

const app = express();
const PORT = process.env.PORT || 8080;

app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || '*'}));
app.use(express.json());
app.use(morgan('dev'));

// API routes first; static hosting added after API to avoid 404 fallthrough

// Health
app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Auth
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'Missing fields' });
    const { user, token } = await registerUser({ name, email, password });
    res.json({ user, token });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Server error' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Missing fields' });
    const { user, token } = await loginUser({ email, password });
    res.json({ user, token });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Server error' });
  }
});

// Parties
app.post('/api/parties', authMiddleware, async (req, res) => {
  try {
    const { name, email, phone } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const result = await run(
      'INSERT INTO parties (user_id, name, email, phone) VALUES (?, ?, ?, ?)',
      [req.userId, name, email || null, phone || null]
    );
    const party = await get('SELECT * FROM parties WHERE id = ?', [result.lastID]);
    res.json(party);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

app.get('/api/parties', authMiddleware, async (req, res) => {
  try {
    const parties = await all('SELECT * FROM parties WHERE user_id = ? ORDER BY name', [req.userId]);
    res.json(parties);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// Sales
app.post('/api/sales', authMiddleware, async (req, res) => {
  try {
    const { date, amount, description } = req.body;
    if (!date || !amount) return res.status(400).json({ error: 'date and amount required' });
    const result = await run(
      'INSERT INTO sales (user_id, date, amount, description) VALUES (?, ?, ?, ?)',
      [req.userId, date, Number(amount), description || null]
    );
    const sale = await get('SELECT * FROM sales WHERE id = ?', [result.lastID]);
    res.json(sale);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

app.get('/api/sales', authMiddleware, async (req, res) => {
  try {
    const { from, to } = req.query;
    const params = [req.userId];
    let sql = 'SELECT * FROM sales WHERE user_id = ?';
    if (from) { sql += ' AND date >= ?'; params.push(from); }
    if (to) { sql += ' AND date <= ?'; params.push(to); }
    sql += ' ORDER BY date DESC, id DESC';
    const sales = await all(sql, params);
    res.json(sales);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// Expenses
app.post('/api/expenses', authMiddleware, async (req, res) => {
  try {
    const { date, amount, category, description } = req.body;
    if (!date || !amount) return res.status(400).json({ error: 'date and amount required' });
    const result = await run(
      'INSERT INTO expenses (user_id, date, amount, category, description) VALUES (?, ?, ?, ?, ?)',
      [req.userId, date, Number(amount), category || null, description || null]
    );
    const expense = await get('SELECT * FROM expenses WHERE id = ?', [result.lastID]);
    res.json(expense);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

app.get('/api/expenses', authMiddleware, async (req, res) => {
  try {
    const { from, to } = req.query;
    const params = [req.userId];
    let sql = 'SELECT * FROM expenses WHERE user_id = ?';
    if (from) { sql += ' AND date >= ?'; params.push(from); }
    if (to) { sql += ' AND date <= ?'; params.push(to); }
    sql += ' ORDER BY date DESC, id DESC';
    const expenses = await all(sql, params);
    res.json(expenses);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// Purchases from Parties
app.post('/api/purchases', authMiddleware, async (req, res) => {
  try {
    const { partyId, date, amount, description } = req.body;
    if (!partyId || !date || !amount) return res.status(400).json({ error: 'partyId, date, amount required' });
    const result = await run(
      'INSERT INTO purchases (user_id, party_id, date, amount, description) VALUES (?, ?, ?, ?, ?)',
      [req.userId, Number(partyId), date, Number(amount), description || null]
    );
    const purchase = await get('SELECT * FROM purchases WHERE id = ?', [result.lastID]);
    res.json(purchase);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

app.get('/api/purchases', authMiddleware, async (req, res) => {
  try {
    const { from, to } = req.query;
    const params = [req.userId];
    let sql = 'SELECT purchases.*, parties.name AS party_name FROM purchases JOIN parties ON parties.id = purchases.party_id WHERE purchases.user_id = ?';
    if (from) { sql += ' AND date >= ?'; params.push(from); }
    if (to) { sql += ' AND date <= ?'; params.push(to); }
    sql += ' ORDER BY date DESC, purchases.id DESC';
    const purchases = await all(sql, params);
    res.json(purchases);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// Summary
app.get('/api/summary', authMiddleware, async (req, res) => {
  try {
    const { from, to } = req.query;
    const whereDate = (table) => {
      const clauses = [];
      const params = [];
      if (from) { clauses.push(`${table}.date >= ?`); params.push(from); }
      if (to) { clauses.push(`${table}.date <= ?`); params.push(to); }
      return { clause: clauses.length ? ` AND ${clauses.join(' AND ')}` : '', params };
    };

    const salesDate = whereDate('sales');
    const expensesDate = whereDate('expenses');
    const purchasesDate = whereDate('purchases');

    const s = await get(`SELECT COALESCE(SUM(amount),0) as total FROM sales WHERE user_id = ?${salesDate.clause}`, [req.userId, ...salesDate.params]);
    const e = await get(`SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE user_id = ?${expensesDate.clause}`, [req.userId, ...expensesDate.params]);
    const p = await get(`SELECT COALESCE(SUM(amount),0) as total FROM purchases WHERE user_id = ?${purchasesDate.clause}`, [req.userId, ...purchasesDate.params]);

    const profit = s.total - e.total - p.total;
    res.json({ totalSales: s.total, totalExpenses: e.total, totalPurchases: p.total, profit });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// Send summary email
app.post('/api/summary/email', authMiddleware, async (req, res) => {
  try {
    const from = req.body.from;
    const to = req.body.to;

    const whereDate = (table) => {
      const clauses = [];
      const params = [];
      if (from) { clauses.push(`${table}.date >= ?`); params.push(from); }
      if (to) { clauses.push(`${table}.date <= ?`); params.push(to); }
      return { clause: clauses.length ? ` AND ${clauses.join(' AND ')}` : '', params };
    };

    const salesDate = whereDate('sales');
    const expensesDate = whereDate('expenses');
    const purchasesDate = whereDate('purchases');

    const s = await get(`SELECT COALESCE(SUM(amount),0) as total FROM sales WHERE user_id = ?${salesDate.clause}`, [req.userId, ...salesDate.params]);
    const e = await get(`SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE user_id = ?${expensesDate.clause}`, [req.userId, ...expensesDate.params]);
    const p = await get(`SELECT COALESCE(SUM(amount),0) as total FROM purchases WHERE user_id = ?${purchasesDate.clause}`, [req.userId, ...purchasesDate.params]);

    const summary = { totalSales: s.total, totalExpenses: e.total, totalPurchases: p.total, profit: s.total - e.total - p.total };
    const html = `<h2>Shop Summary</h2><p>From ${req.body.from || 'beginning'} to ${req.body.to || 'now'}:</p>
      <ul>
        <li>Total Sales: ${summary.totalSales}</li>
        <li>Total Expenses: ${summary.totalExpenses}</li>
        <li>Total Purchases: ${summary.totalPurchases}</li>
        <li><b>Profit: ${summary.profit}</b></li>
      </ul>`;
    const info = await sendSummaryEmail({ to: req.body.to || undefined, subject: 'Your Shop Summary', html });
    res.json({ ok: true, messageId: info.messageId || undefined });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

async function start() {
  await init();
  // Serve static frontend after API routes so /api/* is not shadowed
  app.use('/', express.static(path.join(__dirname, '..')));
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

start();
