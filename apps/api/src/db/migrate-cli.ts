import { env } from '../config/env';
import { closeDb, connectDb } from './client';
import { migrate } from './migrate';

const db = await connectDb();
const applied = await migrate(db);
console.log(`migrations ok on ${env.MONGODB_DB}; newly applied: ${applied.length ? applied.join(', ') : 'none'}`);
await closeDb();
