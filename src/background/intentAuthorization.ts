import type { BrowserIntentAction, BrowserIntentActionKind, TabNavigationOperation } from '../shared/intentTypes';

export interface AuthorizedSenderInfo {
  kind: 'extension_page' | 'content_script';
  tabId?: number;
  tabUrl?: string;
  senderUrl?: string;
}

export interface SenderLike {
  id?: string;
  url?: string;
  origin?: string;
  tab?: {
    id?: number;
    url?: string;
    windowId?: number;
  };
}

export function validateMessageSender(
  sender: SenderLike | undefined,
  expectedRuntimeId: string | undefined,
  extensionBaseUrl: string | undefined
): { ok: true; caller: AuthorizedSenderInfo } | { ok: false; reason: string } {
  if (!expectedRuntimeId || !sender || sender.id !== expectedRuntimeId) {
    return { ok: false, reason: 'untrusted_sender_runtime' };
  }

  // Extension-owned pages (side panel, permission tab, sandbox) have no sender.tab
  // and their sender.url starts with the extension's own chrome-extension://<id>/ origin.
  if (!sender.tab) {
    if (
      extensionBaseUrl &&
      typeof sender.url === 'string' &&
      sender.url.startsWith(extensionBaseUrl)
    ) {
      return {
        ok: true,
        caller: {
          kind: 'extension_page',
          senderUrl: sender.url,
        },
      };
    }
    return { ok: false, reason: 'untrusted_extension_page_sender' };
  }

  if (typeof sender.tab.id !== 'number' || sender.tab.id < 0) {
    return { ok: false, reason: 'missing_sender_tab_id' };
  }

  return {
    ok: true,
    caller: {
      kind: 'content_script',
      tabId: sender.tab.id,
      tabUrl: sender.tab.url,
      senderUrl: sender.url,
    },
  };
}

export function resolveAuthorizedTabId(
  caller: AuthorizedSenderInfo,
  requestedTabId?: number
): { ok: true; tabId?: number } | { ok: false; reason: string } {
  if (caller.kind === 'content_script') {
    if (requestedTabId !== undefined && requestedTabId !== caller.tabId) {
      return { ok: false, reason: 'cross_tab_forbidden' };
    }
    return { ok: true, tabId: caller.tabId };
  }
  return { ok: true, tabId: requestedTabId };
}

export function isConsequentialBrowserAction(action: BrowserIntentAction): boolean {
  if (action.requiresConfirmation) return true;
  if (action.kind === 'tab_navigation' && action.tabOperation === 'close_tab') return true;
  return false;
}

interface ConfirmationRecord {
  token: string;
  tabId: number;
  kind: BrowserIntentActionKind;
  tabOperation?: TabNavigationOperation;
  targetUrl?: string;
  createdAt: number;
  expiresAt: number;
}

function generateConfirmationToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `nudge-conf-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export class BrowserConfirmationStore {
  private readonly records = new Map<string, ConfirmationRecord>();

  constructor(
    private readonly ttlMs = 30_000,
    private readonly minDwellMs = 250
  ) {}

  public prepare(
    tabId: number,
    action: BrowserIntentAction,
    now = Date.now()
  ): { confirmationToken: string; expiresAt: number } {
    this.prune(now);
    const token = generateConfirmationToken();
    const expiresAt = now + this.ttlMs;
    this.records.set(token, {
      token,
      tabId,
      kind: action.kind,
      tabOperation: action.tabOperation,
      targetUrl: action.targetUrl,
      createdAt: now,
      expiresAt,
    });
    return { confirmationToken: token, expiresAt };
  }

  public consume(
    token: string | undefined,
    tabId: number | undefined,
    action: BrowserIntentAction,
    now = Date.now()
  ): { ok: true } | { ok: false; reason: string } {
    this.prune(now);
    if (!token || typeof token !== 'string') {
      return { ok: false, reason: 'confirmation_token_required' };
    }
    const record = this.records.get(token);
    if (!record) {
      return { ok: false, reason: 'confirmation_token_invalid_or_used' };
    }
    // Single-use: consume immediately regardless of outcome
    this.records.delete(token);

    if (now > record.expiresAt) {
      return { ok: false, reason: 'confirmation_token_expired' };
    }
    if (tabId === undefined || record.tabId !== tabId) {
      return { ok: false, reason: 'confirmation_token_tab_mismatch' };
    }
    if (
      record.kind !== action.kind ||
      record.tabOperation !== action.tabOperation ||
      (record.targetUrl !== undefined && record.targetUrl !== action.targetUrl)
    ) {
      return { ok: false, reason: 'confirmation_token_action_mismatch' };
    }
    if (now - record.createdAt < this.minDwellMs) {
      return { ok: false, reason: 'confirmation_dwell_not_met' };
    }
    return { ok: true };
  }

  public clearForTab(tabId: number): void {
    for (const [token, rec] of this.records.entries()) {
      if (rec.tabId === tabId) {
        this.records.delete(token);
      }
    }
  }

  private prune(now: number): void {
    for (const [token, rec] of this.records.entries()) {
      if (now > rec.expiresAt) {
        this.records.delete(token);
      }
    }
  }
}
