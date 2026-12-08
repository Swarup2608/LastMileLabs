'use client';
// TanStack Query hooks, one per operationId used by the screens (BLUEPRINT §5). Keys are per resource; every
// mutation invalidates the order and today queries it can affect (BLUEPRINT §12 interface-forge).
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, call, setSigningOut } from './client';
import type {
  CheckInventoryQuery,
  EmailOrderInput,
  ListNotificationsQuery,
  ListOrdersQuery,
  OrderFieldsPatch,
  PublicUpdateSubmit,
  SimulateRequest,
  StructuredOrderInput,
} from './types';

export const qk = {
  me: ['me'] as const,
  health: ['health'] as const,
  headline: ['public', 'headline'] as const,
  reference: ['reference'] as const,
  clients: (q: string) => ['clients', q] as const,
  orders: (q?: ListOrdersQuery) => (q ? (['orders', q] as const) : (['orders'] as const)),
  order: (id: string) => ['order', id] as const,
  orderRisk: (id: string) => ['order', id, 'risk'] as const,
  audit: (type: string, id: string) => ['audit', type, id] as const,
  notifications: (q?: ListNotificationsQuery) => (q ? (['notifications', q] as const) : (['notifications'] as const)),
  inventory: (q: CheckInventoryQuery) => ['inventory', q] as const,
  summary: ['insights', 'summary'] as const,
  carrierRegion: ['insights', 'carrier-region'] as const,
  clientsAtRisk: ['insights', 'clients-at-risk'] as const,
  today: ['insights', 'today'] as const,
  integrity: ['insights', 'integrity'] as const,
  simulate: (b: SimulateRequest) => ['simulate', b] as const,
  rules: ['rules'] as const,
  updateToken: (t: string) => ['public', 'update', t] as const,
};

/** After any order-affecting mutation: the order, its audit trail, lists, today KPIs and approvals. */
export function invalidateOrderWork(qc: QueryClient, orderId?: string) {
  if (orderId) {
    void qc.invalidateQueries({ queryKey: qk.order(orderId) });
    void qc.invalidateQueries({ queryKey: ['audit'] });
  }
  void qc.invalidateQueries({ queryKey: ['orders'] });
  void qc.invalidateQueries({ queryKey: qk.today });
  void qc.invalidateQueries({ queryKey: ['notifications'] });
  void qc.invalidateQueries({ queryKey: ['insights', 'clients-at-risk'] });
}

// ---------- auth / system ----------
export const useMe = (enabled = true) =>
  useQuery({ queryKey: qk.me, queryFn: () => call(api.GET('/api/auth/me')), retry: false, enabled, staleTime: 60_000 });

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => call(api.POST('/api/auth/login', { body })),
    onSuccess: (res) => {
      setSigningOut(false);
      qc.setQueryData(qk.me, res);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => {
      setSigningOut(true); // refetches racing the sign-out must not redirect to /login?reason=expired (I-06)
      return call(api.POST('/api/auth/logout'));
    },
    onSettled: () => qc.clear(),
  });
}

/** Health drives the degraded banner; polled every 30 s (BLUEPRINT §5 shell). */
export const useHealth = () =>
  useQuery({ queryKey: qk.health, queryFn: () => call(api.GET('/api/health')), refetchInterval: 30_000, retry: 1 });

export const usePublicHeadline = () =>
  useQuery({ queryKey: qk.headline, queryFn: () => call(api.GET('/api/public/headline')), staleTime: 300_000, retry: 1 });

// ---------- reference ----------
export const useReference = () =>
  useQuery({ queryKey: qk.reference, queryFn: () => call(api.GET('/api/reference')), staleTime: Infinity });

export const useClients = (q: string) =>
  useQuery({
    queryKey: qk.clients(q),
    queryFn: () => call(api.GET('/api/clients', { params: { query: { q: q || undefined, limit: 20 } } })),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

// ---------- orders ----------
export const useOrders = (query: ListOrdersQuery, enabled = true) =>
  useQuery({
    queryKey: qk.orders(query),
    queryFn: () => call(api.GET('/api/orders', { params: { query } })),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useOrder = (id: string) =>
  useQuery({ queryKey: qk.order(id), queryFn: () => call(api.GET('/api/orders/{id}', { params: { path: { id } } })), retry: (n, e) => (e as { status?: number }).status !== 404 && n < 1 });

export const useOrderRisk = (id: string, enabled = true) =>
  useQuery({ queryKey: qk.orderRisk(id), queryFn: () => call(api.GET('/api/orders/{id}/risk', { params: { path: { id } } })), enabled });

export const useAudit = (entity_type: 'order' | 'fix_request' | 'notification' | 'rules_config' | 'update_token', entity_id: string, enabled = true) =>
  useQuery({
    queryKey: qk.audit(entity_type, entity_id),
    queryFn: () => call(api.GET('/api/audit', { params: { query: { entity_type, entity_id, page_size: 50 } } })),
    enabled: enabled && !!entity_id,
  });

export const useInventory = (q: CheckInventoryQuery | null) =>
  useQuery({
    queryKey: qk.inventory(q ?? { warehouses: '', lines: '' }),
    queryFn: () => call(api.GET('/api/inventory/check', { params: { query: q! } })),
    enabled: !!q,
    staleTime: 60_000,
  });

export function useCreateEmailOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: EmailOrderInput) => call(api.POST('/api/orders/email', { body })),
    onSuccess: (res) => invalidateOrderWork(qc, res.data.order.order_id),
  });
}

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: StructuredOrderInput) => call(api.POST('/api/orders', { body })),
    onSuccess: (res) => invalidateOrderWork(qc, res.data.order_id),
  });
}

export function useUpdateOrderFields(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OrderFieldsPatch) => call(api.PATCH('/api/orders/{id}/fields', { params: { path: { id } }, body })),
    onSettled: () => invalidateOrderWork(qc, id),
  });
}

export function useDiscardOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => call(api.POST('/api/orders/{id}/discard', { params: { path: { id } }, body: { reason } })),
    onSettled: () => invalidateOrderWork(qc, id),
  });
}

export function useRerunOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST('/api/orders/{id}/rerun', { params: { path: { id } } })),
    onSettled: () => invalidateOrderWork(qc, id),
  });
}

export function useSetShipmentCarrier(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { shipment_id: string; carrier_id: 'A' | 'B' | 'C' | 'D' | 'E' | 'F'; expected_version: number; override_reason?: string }) =>
      call(
        api.POST('/api/orders/{id}/shipments/{shipment_id}/carrier', {
          params: { path: { id, shipment_id: v.shipment_id } },
          body: { carrier_id: v.carrier_id, expected_version: v.expected_version, ...(v.override_reason ? { override_reason: v.override_reason } : {}) },
        }),
      ),
    onSettled: () => invalidateOrderWork(qc, id),
  });
}

export function useSendFixRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => call(api.POST('/api/orders/{id}/fix-request/send', { params: { path: { id } } })),
    onSettled: (_r, _e, id) => invalidateOrderWork(qc, id),
  });
}

export function useCreateNotificationDraft(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST('/api/orders/{id}/notifications', { params: { path: { id } } })),
    onSettled: () => invalidateOrderWork(qc, id),
  });
}

// ---------- notifications ----------
export const useNotifications = (query: ListNotificationsQuery) =>
  useQuery({ queryKey: qk.notifications(query), queryFn: () => call(api.GET('/api/notifications', { params: { query } })) });

export function useUpdateNotificationDraft() {
  return useMutation({
    mutationFn: (v: { id: string; subject?: string; body?: string }) =>
      call(api.PATCH('/api/notifications/{id}', { params: { path: { id: v.id } }, body: { ...(v.subject ? { subject: v.subject } : {}), ...(v.body ? { body: v.body } : {}) } })),
  });
}

export function useApproveNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => call(api.POST('/api/notifications/{id}/approve', { params: { path: { id } } })),
    onSettled: (res) => invalidateOrderWork(qc, res?.data.order_id),
  });
}

export function useRejectNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; reason: string }) => call(api.POST('/api/notifications/{id}/reject', { params: { path: { id: v.id } }, body: { reason: v.reason } })),
    onSettled: (res) => invalidateOrderWork(qc, res?.data.order_id),
  });
}

export function useSimulateInboundReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { from?: string; subject: string; body: string }) => call(api.POST('/api/inbox/simulate', { body })),
    onSuccess: (res) => invalidateOrderWork(qc, res.data.order_id),
  });
}

// ---------- insights ----------
export const useInsightsSummary = () => useQuery({ queryKey: qk.summary, queryFn: () => call(api.GET('/api/insights/summary')), staleTime: 300_000 });
export const useCarrierRegion = () => useQuery({ queryKey: qk.carrierRegion, queryFn: () => call(api.GET('/api/insights/carrier-region')), staleTime: 300_000 });
export const useClientsAtRisk = () => useQuery({ queryKey: qk.clientsAtRisk, queryFn: () => call(api.GET('/api/insights/clients-at-risk')) });
export const useToday = () => useQuery({ queryKey: qk.today, queryFn: () => call(api.GET('/api/insights/today')), refetchInterval: 60_000 });
export const useIntegrity = () => useQuery({ queryKey: qk.integrity, queryFn: () => call(api.GET('/api/insights/integrity')), staleTime: 300_000 });
export const useSimulate = (body: SimulateRequest) =>
  useQuery({ queryKey: qk.simulate(body), queryFn: () => call(api.POST('/api/simulate', { body })), placeholderData: keepPreviousData, staleTime: Infinity });
export const useRules = () => useQuery({ queryKey: qk.rules, queryFn: () => call(api.GET('/api/rules')), staleTime: 300_000 });

// ---------- public update link ----------
export const useUpdateToken = (token: string) =>
  useQuery({ queryKey: qk.updateToken(token), queryFn: () => call(api.GET('/api/public/update/{token}', { params: { path: { token } } })), retry: false });

export const useSubmitUpdateToken = (token: string) =>
  useMutation({ mutationFn: (body: PublicUpdateSubmit) => call(api.POST('/api/public/update/{token}', { params: { path: { token } }, body })) });
