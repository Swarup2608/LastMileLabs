// Contract types, generated from .forge/contracts/openapi.yaml (lib/api/schema.gen.ts). Import response and
// request shapes from here; never hand-write them. Enums, formatters and form validation live in lib/constants.ts, lib/format.ts and lib/validation.ts.
import type { components, operations, paths } from './schema.gen';

export type { components, operations, paths };
type S = components['schemas'];

export type Meta = S['Meta'];
export type ApiErrorBody = S['Error'];
export type ErrorCode = S['Error']['error']['code'];
export type SessionUser = S['SessionUser'];
export type PublicHeadline = S['PublicHeadline'];
export type Health = S['Health'];
export type Reference = S['Reference'];
export type ClientRef = S['ClientRef'];
export type Order = S['Order'];
export type OrderSummary = S['OrderSummary'];
export type OrderRisk = S['OrderRisk'];
export type Shipment = S['Shipment'];
export type Candidate = S['Candidate'];
export type CarrierSuggestion = S['CarrierSuggestion'];
export type RiskAssessment = S['RiskAssessment'];
export type RecommendedAction = S['RecommendedAction'];
export type PipelineStep = S['PipelineStep'];
export type FixRequest = S['FixRequest'];
export type Notification = S['Notification'];
export type ParsedEmail = S['ParsedEmail'];
export type InventoryCheck = S['InventoryCheck'];
export type InsightsSummary = S['InsightsSummary'];
export type CauseShare = S['CauseShare'];
export type CarrierRegionHeatmap = S['CarrierRegionHeatmap'];
export type ClientAtRisk = S['ClientAtRisk'];
export type TodayInsights = S['TodayInsights'];
export type IntegrityItem = S['IntegrityItem'];
export type SimulateRequest = S['SimulateRequest'];
export type SimulateResult = S['SimulateResult'];
export type RulesConfig = S['RulesConfig'];
export type AuditEntry = S['AuditEntry'];
export type Actor = S['Actor'];
export type PublicUpdateForm = S['PublicUpdateForm'];
export type PublicUpdateSubmit = S['PublicUpdateSubmit'];
export type StructuredOrderInput = S['StructuredOrderInput'];
export type EmailOrderInput = S['EmailOrderInput'];
export type OrderFieldsPatch = S['OrderFieldsPatch'];
export type Destination = S['Destination'];
export type LineItemInput = S['LineItemInput'];
export type MissingFieldPath = S['MissingFieldPath'];
export type PipelineStepName = S['PipelineStep']['step'];

export type ListOrdersQuery = NonNullable<operations['listOrders']['parameters']['query']>;
export type ListNotificationsQuery = NonNullable<operations['listNotifications']['parameters']['query']>;
export type ListAuditQuery = operations['listAudit']['parameters']['query'];
export type CheckInventoryQuery = operations['checkInventory']['parameters']['query'];

/** A successful response body for an operation (status 200 or 201). */
type Json<T> = T extends { content: { 'application/json': infer B } } ? B : never;
export type Ok<Op extends keyof operations> = Json<
  operations[Op]['responses'] extends infer R ? (R extends { 200: infer X } ? X : R extends { 201: infer Y } ? Y : never) : never
>;
