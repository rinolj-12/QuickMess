import { useSyncExternalStore } from 'react';
import type { SessionId } from '../utils/schedule';
import type { MappedOrderRecord } from '../utils/orderUtils';
import type { OrdersStoreSnapshot } from '../utils/ordersStoreCore';
import type { WalletStoreSnapshot } from '../utils/walletStoreCore';

export const DEMO_OPEN_SLOT_ID: SessionId = '2'; // Lunch is forced Open in Demo Mode
export const DEMO_INITIAL_BALANCE = 1500;

// Pre-rendered 198x198 crisp PNG QR-pattern pass (zero external dependencies)
export const DEMO_QR_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAMYAAADGCAAAAACs8KCBAAAB7ElEQVR4nO3QQW4EMQhE0blC7n/YyTYRqVJhRwppPquWG0M9v96PqNdfB/idgjGpYEwqGJMKxqSCMam+MT7i+tpfv9VfP+EsAwwYMHYy3rZ8uASTzMwzwIABYzNDhetGuYmYZ4ABAwaMs1j1rvrr58OAAQPGPUP11GWeDQMGDBhdRr5G9STr/fy8BwYMGNsYSXnS/XeeAQYMGNsY3VJD89DqpFswYMD4uZ7LqOH8t4p1VkkeGDBgbGb4QWqE71ff+aMkJBgwYOxkdL99LN/pTxIeDBgw9jBU1UHqJMEkd/1jwYABYzOju1Ld8p3JMyXzYcCAsZnhVybgvPz8HAwDBow9DF91hD+pyxKAn6PuwoABA4YKdHbikarTY2DAgLGNoUao9X6CingWV2WAAQMGDD/0jJE8TZ4EBgwYmxkqRL2Vw9RzeJ6fAAMGjM2MfGge1E/wt9RjwYABYzOjXvMw35PvSk5gwICxmXFTKrrCVLAHwIABA4YaqtaooT50ckthVAYYMGBsY9T1flkdfc9OksCAAQOGj6h4fkLOVn9VBhgwYMBQI7rffkvSrwoGDBgwfMSbni4JBgwYMJJrtedsfeUpMAwYMGB0R9e4fmUSTj2BulVPYMCAsYfxfwvGpIIxqWBMKhiTCsakegjjE/a+9HY19vrpAAAAAElFTkSuQmCC';

export interface DemoMenuItemRaw {
  meitid: string;
  meitdes: string;
  dispname: string;
  retrt: number;
  skuid: string;
  tb: string;
  odtdes: string;
  type: string;
  dtstr: string;
  StockQty: number;
}

export interface DemoOrderItemDetail {
  itmdes: string;
  pqty: number;
  rt: number;
  itot: number;
}

interface PendingOrderDraft {
  orderNo: string;
  items: Array<{ pid: string; quantity: number; ides: string; rt: number; amt: number }>;
  total: number;
  mealSlot: string;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatIstDateStr(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const d = ist.getUTCDate().toString().padStart(2, '0');
  const m = MONTH_NAMES[ist.getUTCMonth()];
  const y = ist.getUTCFullYear();
  return `${d}-${m}-${y}`;
}

function formatIstTime12h(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  let hours = ist.getUTCHours();
  const mins = ist.getUTCMinutes().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${hours.toString().padStart(2, '0')}:${mins} ${ampm}`;
}

function buildInitialMenu(): Record<SessionId, DemoMenuItemRaw[]> {
  const todayStr = formatIstDateStr(new Date());
  return {
    '1': [
      { meitid: '9101', meitdes: 'MASALA DOSA', dispname: 'Masala Dosa with Chutney', retrt: 55, skuid: '101', tb: '1', odtdes: 'BREAKFAST', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9102', meitdes: 'IDLI SAMBAR', dispname: 'Idli Sambar (3 Pcs)', retrt: 40, skuid: '102', tb: '1', odtdes: 'BREAKFAST', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9103', meitdes: 'POHA', dispname: 'Kanda Poha', retrt: 35, skuid: '103', tb: '1', odtdes: 'BREAKFAST', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9104', meitdes: 'FILTER COFFEE', dispname: 'Hot Filter Coffee', retrt: 25, skuid: '104', tb: '1', odtdes: 'BREAKFAST', type: 'V', dtstr: todayStr, StockQty: 0 },
    ],
    '2': [
      { meitid: '9201', meitdes: 'CHICKEN BIRYANI', dispname: 'Hyderabadi Chicken Biryani', retrt: 130, skuid: '201', tb: '2', odtdes: 'LUNCH', type: 'N', dtstr: todayStr, StockQty: 14 },
      { meitid: '9202', meitdes: 'PANEER BUTTER MASALA & NAAN', dispname: 'Paneer Butter Masala + 2 Naan', retrt: 115, skuid: '202', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 18 },
      { meitid: '9203', meitdes: 'VEG FRIED RICE', dispname: 'Wok Tossed Veg Fried Rice', retrt: 85, skuid: '203', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 22 },
      { meitid: '9204', meitdes: 'EGG FRIED RICE', dispname: 'Egg Fried Rice', retrt: 95, skuid: '204', tb: '2', odtdes: 'LUNCH', type: 'N', dtstr: todayStr, StockQty: 16 },
      { meitid: '9205', meitdes: 'CHOLE BHATURE', dispname: 'Punjabi Chole Bhature', retrt: 80, skuid: '205', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 12 },
      { meitid: '9206', meitdes: 'CURD RICE', dispname: 'Tempered Curd Rice', retrt: 50, skuid: '206', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 25 },
      { meitid: '9207', meitdes: 'WATERMELON JUICE', dispname: 'Fresh Watermelon Juice', retrt: 45, skuid: '207', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 20 },
      { meitid: '9208', meitdes: 'COLD COFFEE', dispname: 'Iced Cold Coffee', retrt: 55, skuid: '208', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 15 },
      { meitid: '9209', meitdes: 'GULAB JAMUN', dispname: 'Warm Gulab Jamun (2 Pcs)', retrt: 40, skuid: '209', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 30 },
      { meitid: '9210', meitdes: 'MASALA BUTTERMILK', dispname: 'Chilled Masala Chaas', retrt: 30, skuid: '210', tb: '2', odtdes: 'LUNCH', type: 'V', dtstr: todayStr, StockQty: 24 },
    ],
    '3': [
      { meitid: '9301', meitdes: 'PUNJABI SAMOSA', dispname: 'Punjabi Samosa (2 Pcs)', retrt: 30, skuid: '301', tb: '3', odtdes: 'SNACKS', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9302', meitdes: 'VEG PUFF', dispname: 'Crispy Veg Puff', retrt: 25, skuid: '302', tb: '3', odtdes: 'SNACKS', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9303', meitdes: 'MASALA CHAI', dispname: 'Hot Masala Tea', retrt: 20, skuid: '303', tb: '3', odtdes: 'SNACKS', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9304', meitdes: 'LEMON MINT JUICE', dispname: 'Fresh Lime Mint Cooler', retrt: 35, skuid: '304', tb: '3', odtdes: 'SNACKS', type: 'V', dtstr: todayStr, StockQty: 0 },
    ],
    '4': [
      { meitid: '9401', meitdes: 'CHAPATI PANEER COMBO', dispname: '3 Chapati + Paneer Kadai', retrt: 110, skuid: '401', tb: '4', odtdes: 'DINNER', type: 'V', dtstr: todayStr, StockQty: 0 },
      { meitid: '9402', meitdes: 'PAROTTA CHICKEN CURRY', dispname: '2 Malabar Parotta + Chicken Curry', retrt: 125, skuid: '402', tb: '4', odtdes: 'DINNER', type: 'N', dtstr: todayStr, StockQty: 0 },
      { meitid: '9403', meitdes: 'EGG DOSA', dispname: 'Roast Egg Dosa', retrt: 75, skuid: '403', tb: '4', odtdes: 'DINNER', type: 'N', dtstr: todayStr, StockQty: 0 },
      { meitid: '9404', meitdes: 'MANGO LASSI', dispname: 'Thick Mango Lassi', retrt: 60, skuid: '404', tb: '4', odtdes: 'DINNER', type: 'V', dtstr: todayStr, StockQty: 0 },
    ],
  };
}

function buildInitialOrders(): {
  orders: MappedOrderRecord[];
  itemsByOrderId: Record<string, DemoOrderItemDetail[]>;
} {
  const now = new Date();
  const todayStr = formatIstDateStr(now);
  const yesterdayStr = formatIstDateStr(new Date(now.getTime() - 86_400_000));
  const twoDaysAgoStr = formatIstDateStr(new Date(now.getTime() - 2 * 86_400_000));

  const orders: MappedOrderRecord[] = [
    {
      orderId: 'DEMO-1003',
      sname: 'Breakfast',
      date: todayStr,
      time: '08:45 AM',
      total: 80,
      status: 'Delivered',
      cancelStatus: '',
    },
    {
      orderId: 'DEMO-1002',
      sname: 'Dinner',
      date: yesterdayStr,
      time: '08:15 PM',
      total: 170,
      status: 'Delivered',
      cancelStatus: '',
    },
    {
      orderId: 'DEMO-1001',
      sname: 'Lunch',
      date: twoDaysAgoStr,
      time: '01:05 PM',
      total: 175,
      status: 'Delivered',
      cancelStatus: '',
    },
  ];

  const itemsByOrderId: Record<string, DemoOrderItemDetail[]> = {
    'DEMO-1003': [
      { itmdes: 'MASALA DOSA', pqty: 1, rt: 55, itot: 55 },
      { itmdes: 'FILTER COFFEE', pqty: 1, rt: 25, itot: 25 },
    ],
    'DEMO-1002': [
      { itmdes: 'CHAPATI PANEER COMBO', pqty: 1, rt: 110, itot: 110 },
      { itmdes: 'MANGO LASSI', pqty: 1, rt: 60, itot: 60 },
    ],
    'DEMO-1001': [
      { itmdes: 'CHICKEN BIRYANI', pqty: 1, rt: 130, itot: 130 },
      { itmdes: 'WATERMELON JUICE', pqty: 1, rt: 45, itot: 45 },
    ],
  };

  return { orders, itemsByOrderId };
}

class DemoStoreController {
  private enabled = false;
  private balance = DEMO_INITIAL_BALANCE;
  private cart: Record<string, any> = {};
  private needsBalanceReload = false;
  private nextOrderSeq = 1004;
  private menuBySlot: Record<SessionId, DemoMenuItemRaw[]> = buildInitialMenu();
  private orders: MappedOrderRecord[] = [];
  private orderItemsByOrderId: Record<string, DemoOrderItemDetail[]> = {};
  private pendingDraft: PendingOrderDraft | null = null;
  private lastSyncedAt = Date.now();

  private listeners = new Set<() => void>();
  private modeChangeListeners = new Set<(enteringDemo: boolean) => void>();
  private walletSnap: WalletStoreSnapshot = {
    balance: DEMO_INITIAL_BALANCE,
    loaded: true,
    loading: false,
    lastSyncedAt: Date.now(),
  };
  private ordersSnap: OrdersStoreSnapshot = {
    orders: [],
    loaded: true,
    loading: false,
    lastSyncedAt: Date.now(),
  };

  constructor() {
    this.resetSandboxData();
  }

  private resetSandboxData(): void {
    const initial = buildInitialOrders();
    this.balance = DEMO_INITIAL_BALANCE;
    this.cart = {};
    this.needsBalanceReload = false;
    this.nextOrderSeq = 1004;
    this.menuBySlot = buildInitialMenu();
    this.orders = initial.orders;
    this.orderItemsByOrderId = initial.itemsByOrderId;
    this.pendingDraft = null;
    this.lastSyncedAt = Date.now();
    this.syncSnapshots();
  }

  private syncSnapshots(): void {
    this.walletSnap = {
      balance: this.balance,
      loaded: true,
      loading: false,
      lastSyncedAt: this.lastSyncedAt,
    };
    this.ordersSnap = {
      orders: this.orders,
      loaded: true,
      loading: false,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Non-fatal
      }
    }
  }

  private emitModeChange(enteringDemo: boolean): void {
    for (const listener of this.modeChangeListeners) {
      try {
        listener(enteringDemo);
      } catch {
        // Non-fatal
      }
    }
  }

  registerModeChangeListener(listener: (enteringDemo: boolean) => void): () => void {
    this.modeChangeListeners.add(listener);
    return () => {
      this.modeChangeListeners.delete(listener);
    };
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getEnabledSnapshot = (): boolean => {
    return this.enabled;
  };

  enable(): void {
    if (this.enabled) return;
    this.resetSandboxData();
    this.enabled = true;
    this.emitModeChange(true);
    this.emit();
  }

  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.resetSandboxData();
    this.emitModeChange(false);
    this.emit();
  }

  toggle(): boolean {
    if (this.enabled) {
      this.disable();
      return false;
    }
    this.enable();
    return true;
  }

  getSession() {
    return {
      regNo: 'DEMO2026',
      internalId: '9999999999',
      logId: 'demo',
      name: 'Demo Student',
      outLetId: '2',
      pin: '1234',
    };
  }

  getSlotCountdownStatus(sessionId: SessionId): {
    state: 'open' | 'upcoming' | 'closed';
    label: string;
    urgent: boolean;
    minutesRemaining: number;
  } {
    if (sessionId === DEMO_OPEN_SLOT_ID) {
      return {
        state: 'open',
        label: 'Closes in 42m',
        urgent: false,
        minutesRemaining: 42,
      };
    }
    if (sessionId === '1') {
      return {
        state: 'closed',
        label: 'Closed for today',
        urgent: false,
        minutesRemaining: 0,
      };
    }
    if (sessionId === '3') {
      return {
        state: 'upcoming',
        label: 'Opens in 1h 15m',
        urgent: false,
        minutesRemaining: 75,
      };
    }
    return {
      state: 'upcoming',
      label: 'Opens in 4h 15m',
      urgent: false,
      minutesRemaining: 255,
    };
  }

  getCart(): Record<string, any> {
    return this.cart;
  }

  updateCart(next: Record<string, any>): void {
    this.cart = next && typeof next === 'object' ? next : {};
  }

  clearCart(): void {
    this.cart = {};
  }

  getNeedsBalanceReload(): boolean {
    return this.needsBalanceReload;
  }

  setNeedsBalanceReload(val: boolean): void {
    this.needsBalanceReload = val;
  }

  getWalletSnapshot(): WalletStoreSnapshot {
    return this.walletSnap;
  }

  getOrdersSnapshot(): OrdersStoreSnapshot {
    return this.ordersSnap;
  }

  getBalance(): number {
    return this.balance;
  }

  setBalance(next: number): void {
    if (!Number.isFinite(next)) return;
    this.balance = next;
    this.lastSyncedAt = Date.now();
    this.syncSnapshots();
    this.emit();
  }

  getMenu(sessionNo: string): DemoMenuItemRaw[] {
    const sid = (sessionNo as SessionId) || DEMO_OPEN_SLOT_ID;
    const list = this.menuBySlot[sid] ?? [];
    return list.map((item) => ({ ...item }));
  }

  getRawOrders(): any[] {
    return this.orders.map((o) => ({
      OrderId: o.orderId,
      sname: o.sname,
      OrderDate: o.date,
      OrderTime: o.time,
      NetAmount: o.total,
      Status: o.status,
      CancelStatus: o.cancelStatus,
    }));
  }

  getOrderItems(orderId: string): DemoOrderItemDetail[] {
    return (this.orderItemsByOrderId[orderId] ?? []).map((it) => ({ ...it }));
  }

  getQRData(_orderId: string): string {
    return `"${DEMO_QR_PNG_BASE64}"`;
  }

  allocateOrderDetails(): Array<{ OrderNo: string }> {
    const orderNo = `DEMO-${this.nextOrderSeq}`;
    this.nextOrderSeq += 1;
    return [{ OrderNo: orderNo }];
  }

  async placeOrder(payload: any): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 220));
    const itemsRaw: any[] = Array.isArray(payload?.items) ? payload.items : [];
    const orderNo = String(payload?.OrderNumber || `DEMO-${this.nextOrderSeq}`);
    const total = Number.parseFloat(String(payload?.ItemTotal ?? '0')) || 0;
    const mealSlot = String(itemsRaw[0]?.sname || 'LUNCH');

    // Verify mock stock availability
    const openMenu = this.menuBySlot[DEMO_OPEN_SLOT_ID];
    for (const reqItem of itemsRaw) {
      const pid = String(reqItem.pid ?? '');
      const qty = Number(reqItem.quantity ?? 0);
      const found = openMenu.find((m) => m.meitid === pid);
      if (!found || found.StockQty < qty) {
        return '0';
      }
    }

    this.pendingDraft = {
      orderNo,
      total,
      mealSlot,
      items: itemsRaw.map((r) => ({
        pid: String(r.pid ?? ''),
        quantity: Number(r.quantity ?? 1) || 1,
        ides: String(r.ides ?? 'Item'),
        rt: Number(r.rt ?? 0) || 0,
        amt: Number(r.amt ?? 0) || 0,
      })),
    };
    return '1';
  }

  async payOrder(payload: any): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 260));
    const orderNo = String(payload?.OrderNumber || this.pendingDraft?.orderNo || `DEMO-${this.nextOrderSeq}`);
    const amount = Number.parseFloat(String(payload?.OrderAmount ?? this.pendingDraft?.total ?? '0')) || 0;

    if (amount > this.balance) {
      return '0|Insufficient demo wallet balance';
    }

    this.balance = Math.max(0, this.balance - amount);

    // Deduct stock from open slot menu
    const draft = this.pendingDraft;
    if (draft && draft.orderNo === orderNo) {
      const openMenu = this.menuBySlot[DEMO_OPEN_SLOT_ID];
      for (const purchased of draft.items) {
        const target = openMenu.find((m) => m.meitid === purchased.pid);
        if (target) {
          target.StockQty = Math.max(0, target.StockQty - purchased.quantity);
        }
      }

      const now = new Date();
      const newOrder: MappedOrderRecord = {
        orderId: orderNo,
        sname: draft.mealSlot.charAt(0).toUpperCase() + draft.mealSlot.slice(1).toLowerCase(),
        date: formatIstDateStr(now),
        time: formatIstTime12h(now),
        total: amount,
        status: 'Success',
        cancelStatus: '',
      };
      this.orders = [newOrder, ...this.orders];
      this.orderItemsByOrderId[orderNo] = draft.items.map((it) => ({
        itmdes: it.ides,
        pqty: it.quantity,
        rt: it.rt,
        itot: it.amt,
      }));
      this.pendingDraft = null;
    }

    this.lastSyncedAt = Date.now();
    this.syncSnapshots();
    this.emit();
    return `1|Demo order ${orderNo} confirmed`;
  }
}

export const demoStore = new DemoStoreController();

export function isDemoMode(): boolean {
  return demoStore.isEnabled();
}

export function registerDemoModeChangeListener(
  listener: (enteringDemo: boolean) => void,
): () => void {
  return demoStore.registerModeChangeListener(listener);
}

export function useDemoMode(): boolean {
  return useSyncExternalStore(
    demoStore.subscribe,
    demoStore.getEnabledSnapshot,
    demoStore.getEnabledSnapshot,
  );
}
