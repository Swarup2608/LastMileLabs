import { type Collection, type Db, type Document, MongoClient } from 'mongodb';
import { env } from '../config/env';
import type {
  AuditDoc,
  CarrierDoc,
  ClientDoc,
  ComboRateDoc,
  DeliveryDoc,
  DistanceDoc,
  FixRequestDoc,
  InsightsCacheDoc,
  InventoryDoc,
  LaneStatDoc,
  LlmCacheDoc,
  NotificationDoc,
  OrderDoc,
  ParsedEmailDoc,
  RevokedSessionDoc,
  RiskAssessmentDoc,
  RulesDoc,
  SkuDoc,
  UpdateTokenDoc,
  UserDoc,
  WarehouseDoc,
} from './types';

let client: MongoClient | null = null;
let database: Db | null = null;

export async function connectDb(uri = env.MONGODB_URI, dbName = env.MONGODB_DB): Promise<Db> {
  if (database) return database;
  client = new MongoClient(uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 5000, appName: 'lml-api' });
  await client.connect();
  database = client.db(dbName);
  return database;
}

export function db(): Db {
  if (!database) throw new Error('Database not connected; call connectDb() first');
  return database;
}

export async function closeDb(): Promise<void> {
  await client?.close();
  client = null;
  database = null;
}

export async function pingDb(): Promise<boolean> {
  try {
    await db().command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

const c = <T extends Document>(name: string) => () => db().collection<T>(name) as Collection<T>;

export const cols = {
  clients: c<ClientDoc>('clients'),
  carriers: c<CarrierDoc>('carriers'),
  warehouses: c<WarehouseDoc>('warehouses'),
  distances: c<DistanceDoc>('warehouse_city_distance'),
  deliveries: c<DeliveryDoc>('deliveries'),
  penalties: c<{ _id: string; delivery_id: string; client_id: string; days_late: number; penalty_inr: number }>('sla_penalties'),
  complaints: c<Document & { _id: string; client_id: string; delivery_id: string }>('complaints'),
  timeStudy: c<Document & { _id: string }>('cs_time_study'),
  combos: c<ComboRateDoc>('cause_combo_rates'),
  laneStats: c<LaneStatDoc>('lane_stats'),
  insights: c<InsightsCacheDoc>('insights_cache'),
  rules: c<RulesDoc>('rules_config'),
  skus: c<SkuDoc>('skus'),
  inventory: c<InventoryDoc>('inventory'),
  orders: c<OrderDoc>('orders'),
  parsedEmails: c<ParsedEmailDoc>('parsed_emails'),
  assessments: c<RiskAssessmentDoc>('risk_assessments'),
  fixRequests: c<FixRequestDoc>('fix_requests'),
  updateTokens: c<UpdateTokenDoc>('update_tokens'),
  notifications: c<NotificationDoc>('notifications'),
  audit: c<AuditDoc>('audit_log'),
  users: c<UserDoc>('users'),
  revokedSessions: c<RevokedSessionDoc>('revoked_sessions'),
  llmCache: c<LlmCacheDoc>('llm_cache'),
  counters: c<{ _id: string; seq: number }>('counters'),
  demoBatches: c<{ _id: string; generated_at: Date; count: number; seed: number }>('demo_batches'),
  migrations: c<{ _id: string; applied_at: Date }>('migrations'),
  seedState: c<Document & { _id: string }>('seed_state'),
};
