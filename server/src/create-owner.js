import { randomUUID } from 'node:crypto';
import { newSecret, passwordHash } from './auth.js';
import { openDatabase, transaction } from './database.js';

const username = process.argv[2];
if (!username || !/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) {
  console.error('Usage: npm run owner -- <username>');
  process.exit(1);
}

const db = openDatabase();
try {
  const password = newSecret();
  const hash = await passwordHash(password);
  transaction(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE role = ?').get('owner')) {
      throw new Error('An owner already exists.');
    }
    db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').run(
      randomUUID(), username, hash, 'owner'
    );
  });
  console.log('Username: %s\nPassword: %s', username, password);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
