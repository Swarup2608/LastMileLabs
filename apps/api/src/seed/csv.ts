// CSV → typed documents. Files are read in place from DATA_DIR (never copied).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { diffDays, istDate, istHour, parseIstTimestamp } from '../domain';
import type { CarrierDoc, ClientDoc, DeliveryDoc, DistanceDoc, WarehouseDoc } from '../db/types';

export interface CsvFile<T> {
  file: string;
  sha256: string;
  docs: T[];
}

type Row = Record<string, string>;

export function fileSha(dir: string, file: string): string {
  return createHash('sha256').update(readFileSync(path.join(dir, file))).digest('hex');
}

function read(dir: string, file: string): { sha256: string; rows: Row[] } {
  const buf = readFileSync(path.join(dir, file));
  return { sha256: createHash('sha256').update(buf).digest('hex'), rows: parse(buf, { columns: true, skip_empty_lines: true, trim: true }) as Row[] };
}

const yn = (v: string) => v === 'Y';
const n = (v: string) => Number(v);
const nOrNull = (v: string) => (v === '' ? null : Number(v));

export function loadClients(dir: string): CsvFile<ClientDoc> {
  const { sha256, rows } = read(dir, 'clients.csv');
  return {
    file: 'clients.csv',
    sha256,
    docs: rows.map((r) => ({
      _id: r.client_id,
      client_name: r.client_name,
      city: r.city,
      region: r.region,
      primary_order_channel: r.primary_order_channel,
      account_tier: r.account_tier,
      sla_penalty_clause: yn(r.sla_penalty_clause),
      annual_revenue_inr: n(r.annual_revenue_inr),
      account_status: r.account_status as ClientDoc['account_status'],
    })),
  };
}

export function loadCarriers(dir: string): CsvFile<Omit<CarrierDoc, 'rate_model'>> {
  const { sha256, rows } = read(dir, 'carriers.csv');
  return {
    file: 'carriers.csv',
    sha256,
    docs: rows.map((r) => ({
      _id: r.carrier_id,
      carrier_name: r.carrier_name,
      has_api: yn(r.has_api),
      delivery_event_feed: r.delivery_event_feed,
      preferred_supplier_agreement: yn(r.preferred_supplier_agreement),
      base_rate_inr: n(r.base_rate_inr),
    })),
  };
}

export function loadWarehouses(dir: string): CsvFile<WarehouseDoc> {
  const { sha256, rows } = read(dir, 'warehouses.csv');
  return {
    file: 'warehouses.csv',
    sha256,
    docs: rows.map((r) => ({
      _id: r.warehouse_id,
      warehouse_name: r.warehouse_name,
      city: r.city,
      state: r.state,
      region: r.region,
      pick_list_cutoff: r.pick_list_cutoff,
      carrier_collection_window: r.carrier_collection_window,
    })),
  };
}

/** Wide 10×10 matrix → long form. */
export function loadDistances(dir: string): CsvFile<DistanceDoc> {
  const { sha256, rows } = read(dir, 'warehouse_city_distance_km.csv');
  const docs: DistanceDoc[] = [];
  for (const r of rows) {
    for (const [city, km] of Object.entries(r)) {
      if (city === 'warehouse_id') continue;
      docs.push({ _id: `${r.warehouse_id}|${city}`, warehouse_id: r.warehouse_id, city, km: n(km) });
    }
  }
  return { file: 'warehouse_city_distance_km.csv', sha256, docs };
}

export function loadDeliveries(dir: string): CsvFile<DeliveryDoc> {
  const { sha256, rows } = read(dir, 'deliveries.csv');
  const docs = rows.map((r): DeliveryDoc => {
    const received = parseIstTimestamp(r.order_received_ts);
    const shipped = parseIstTimestamp(r.shipped_ts);
    const actual = nOrNull(r.actual_route_km);
    const planned = n(r.planned_route_km);
    const stock = yn(r.nearest_warehouse_had_stock);
    return {
      _id: r.delivery_id,
      order_id: r.order_id,
      client_id: r.client_id,
      order_channel: r.order_channel as DeliveryDoc['order_channel'],
      email_format_id: r.email_format_id === '' ? null : Number(r.email_format_id),
      order_received_ts: received,
      commitment_type: r.commitment_type as DeliveryDoc['commitment_type'],
      promised_date: r.promised_date,
      address_status: r.address_status as DeliveryDoc['address_status'],
      pick_list_date: r.pick_list_date,
      shipped_ts: shipped,
      destination_region: r.destination_region,
      destination_city: r.destination_city,
      nearest_warehouse_id: r.nearest_warehouse_id,
      fulfilment_warehouse_id: r.fulfilment_warehouse_id,
      nearest_warehouse_had_stock: stock,
      distance_km: n(r.distance_km),
      carrier_id: r.carrier_id,
      carrier_rate_inr: n(r.carrier_rate_inr),
      stops_on_route: n(r.stops_on_route),
      planned_route_km: planned,
      actual_route_km: actual,
      delivered_date: r.delivered_date,
      days_late: n(r.days_late),
      on_time: yn(r.on_time),
      redelivery_cost_inr: n(r.redelivery_cost_inr),
      // derived (schema.md "deliveries" derived table)
      received_hour: istHour(received),
      pick_list_lag_days: diffDays(istDate(received), r.pick_list_date),
      route_dev_ratio: actual === null || !planned ? null : actual / planned,
      is_late: !yn(r.on_time),
      wrong_warehouse: stock && r.fulfilment_warehouse_id !== r.nearest_warehouse_id,
      route_km_missing: actual === null,
      delivered_before_shipped: r.delivered_date < istDate(shipped),
    };
  });
  return { file: 'deliveries.csv', sha256, docs };
}

export function loadPenalties(dir: string) {
  const { sha256, rows } = read(dir, 'sla_penalties.csv');
  return {
    file: 'sla_penalties.csv',
    sha256,
    docs: rows.map((r) => ({ _id: r.penalty_id, delivery_id: r.delivery_id, client_id: r.client_id, days_late: n(r.days_late), penalty_inr: n(r.penalty_inr) })),
  };
}

export function loadComplaints(dir: string) {
  const { sha256, rows } = read(dir, 'complaints.csv');
  return {
    file: 'complaints.csv',
    sha256,
    docs: rows.map((r) => ({
      _id: r.complaint_id,
      complaint_date: r.complaint_date,
      client_id: r.client_id,
      delivery_id: r.delivery_id,
      channel: r.channel,
      category: r.category,
      escalated_to_account_owner: yn(r.escalated_to_account_owner),
      text: r.text,
    })),
  };
}

export function loadTimeStudy(dir: string) {
  const { sha256, rows } = read(dir, 'customer_success_time_study.csv');
  return {
    file: 'customer_success_time_study.csv',
    sha256,
    docs: rows.map((r) => ({
      _id: r.staff_id,
      staff_name: r.staff_name,
      week_of: r.week_of,
      hours_total: n(r.hours_total),
      hours_on_delivery_complaints: n(r.hours_on_delivery_complaints),
      hours_keying_email_orders: n(r.hours_keying_email_orders),
      hours_on_proactive_client_work: n(r.hours_on_proactive_client_work),
    })),
  };
}
