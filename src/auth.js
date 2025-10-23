const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { get, run } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

async function registerUser({ name, email, password }) {
  const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) {
    const err = new Error('Email already registered');
    err.status = 409;
    throw err;
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const res = await run(
    'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
    [name, email, passwordHash]
  );
  const user = { id: res.lastID, name, email };
  const token = jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: '7d' });
  return { user, token };
}

async function loginUser({ email, password }) {
  const row = await get('SELECT id, name, email, password_hash FROM users WHERE email = ?', [email]);
  if (!row) {
    const err = new Error('Invalid credentials');
    err.status = 401;
    throw err;
  }
  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) {
    const err = new Error('Invalid credentials');
    err.status = 401;
    throw err;
  }
  const token = jwt.sign({ sub: row.id }, JWT_SECRET, { expiresIn: '7d' });
  return { user: { id: row.id, name: row.name, email: row.email }, token };
}

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.sub;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

module.exports = { registerUser, loginUser, authMiddleware };
