// Remove everything stored about one player:   npm run delete-user -- <fluxer-user-id> [--yes]
// Without --yes it only shows what would be removed. Safe to run while the service is running.
import { config } from '../src/config.js';
import { Store } from '../src/db.js';

const [id, flag] = process.argv.slice(2);
if (!id || !/^\d+$/.test(id) || (flag !== undefined && flag !== '--yes')) {
  console.error('Usage: npm run delete-user -- <numeric Fluxer user id> [--yes]');
  process.exit(1);
}
const store = new Store(config.dbPath);
const found = store.userFootprint(id);
const total = Object.values(found).reduce((a, b) => a + b, 0);
if (!total) { console.log(`Nothing is stored for user ${id}.`); process.exit(0); }
const user = store.getUser(id);
console.log(`Stored for ${user ? `${user.global_name ?? user.username} (${id})` : id}:`, found);
if (flag !== '--yes') { console.log('\nThis was a dry run. Run again with --yes to delete it.'); process.exit(0); }
console.log('Deleted:', store.deleteUser(id));
console.log('Posts already made in chat are ordinary messages and must be removed in Fluxer.');
