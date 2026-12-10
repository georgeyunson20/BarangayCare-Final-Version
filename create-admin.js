
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const username = process.env.ADMIN_USERNAME || process.argv[2];
const password = process.env.ADMIN_PASSWORD || process.argv[3];
const fullName = process.env.ADMIN_FULL_NAME || process.argv[4] || 'Administrator';

if (!username || !password) {
  console.error('Admin username or password is missing.');
  process.exit(1);
}

if (username.trim().length < 3 || password.length < 8 || !fullName.trim()) {
  console.error('Invalid administrator credentials.');
  process.exit(1);
}

const DB_FILE = path.join(__dirname, 'database', 'barangaycare.db');

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new DatabaseSync(DB_FILE);

db.exec('PRAGMA foreign_keys = ON;');

db.exec(
  fs.readFileSync(
    path.join(__dirname, 'database', 'schema.sql'),
    'utf8'
  )
);

const exists = db.prepare(
  'SELECT role FROM users WHERE username = ?'
).get(username.trim());

if (exists) {
  db.close();

  if (exists.role !== 'admin') {
    console.error('Username belongs to a non-admin account.');
    process.exit(1);
  }

  console.log('Administrator account already exists.');
  process.exit(0);
}

const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, salt, 32).toString('hex');

db.prepare(
  'INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)'
).run(
  username.trim(),
  `${salt}:${hash}`,
  fullName.trim(),
  'admin'
);

console.log('Administrator account created successfully.');

db.close();
