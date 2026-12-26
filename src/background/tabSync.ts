import {
  classifyInjectionError,
  evaluateTabEligibility,
  type TabEligibilityResult,
} from '../shared/tabEligibility';
import type { ExtensionMessage } from '../shared/types';

export type TabSyncState =
  | 'synced'
  | 'injected_and_synced'
  | 'sync_failed'
  | 'disabled_idle'
  | 'unsupported'
  | 'pending_url'
  | 'file_access_denied'
  | 'injection_failed'
  | 'scripting_unavailable'
  | 'tab_missing';

export interface TabSyncResult {
  ok: boolean;
  tabId: number;
  url?: string;
  globalEnabled: boolean;
  injected: boolean;
  state: TabSyncState;
  eligibility?: TabEligibilityResult;
  errorMessage?: string;
  status?: ExtensionMessage['status'];
}

export interface TabSyncDeps {
  getGlobalEnabled: () => Promise<boolean>;
  getExtensionOrigin: () => string | undefined;
  tabs: {
    get?: (tabId: number) => Promise<chrome.tabs.Tab>;
    query?: (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>;
    sendMessage?: (tabId: number, message: ExtensionMessage) => Promise<unknown>;
  };
  scripting?: {
    executeScript?: (injection: {
      target: { tabId: number };
      files: string[];
    }) => Promise<unknown>;
  };
  contentScriptFiles?: string[];
}

export class TabCompanionSyncCoordinator {
  private tabLocks = new Map<number, Promise<void>>();

  constructor(private readonly deps: TabSyncDeps) {}

  private runWithTabLock<T>(tabId: number, task: () => Promise<T>): Promise<T> {
    const prev = this.tabLocks.get(tabId) ?? Promise.resolve();
    const resultPromise = prev.then(task, task);
    const tail = resultPromise.then(
      () => undefined,
      () => undefined
    );
    this.tabLocks.set(tabId, tail);
    void tail.finally(() => {
      if (this.tabLocks.get(tabId) === tail) {
        this.tabLocks.delete(tabId);
      }
    });
    return resultPromise;
  }

  public syncTab(
    tabId: number,
    options?: { overrideGlobalEnabled?: boolean; forceInject?: boolean }
  ): Promise<TabSyncResult> {
    return this.runWithTabLock(tabId, () =>
      this.syncTabUnlocked(tabId, options?.overrideGlobalEnabled, Boolean(options?.forceInject))
    );
  }

  public async syncActiveTab(options?: {
    overrideGlobalEnabled?: boolean;
    forceInject?: boolean;
  }): Promise<TabSyncResult | null> {
    const tabs = (await this.deps.tabs.query?.({ active: true, currentWindow: true })) ?? [];
    const active = tabs[0];
    if (active?.id === undefined) return null;
    return this.syncTab(active.id, options);
  }

  public async syncAllEligibleTabs(overrideGlobalEnabled?: boolean): Promise<TabSyncResult[]> {
    const globalEnabled = overrideGlobalEnabled ?? (await this.deps.getGlobalEnabled());
    const tabs = (await this.deps.tabs.query?.({})) ?? [];
    const sorted = [...tabs].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));

    const results: TabSyncResult[] = [];
    for (const tab of sorted) {
      if (tab.id === undefined) continue;
      results.push(
        await this.syncTab(tab.id, {
          overrideGlobalEnabled: globalEnabled,
          forceInject: false,
        })
      );
    }
    return results;
  }

  private async syncTabUnlocked(
    tabId: number,
    overrideGlobalEnabled: boolean | undefined,
    forceInject: boolean
  ): Promise<TabSyncResult> {
    const globalEnabled = overrideGlobalEnabled ?? (await this.deps.getGlobalEnabled());

    let tab: chrome.tabs.Tab | undefined;
    try {
      tab = await this.deps.tabs.get?.(tabId);
    } catch {
      tab = undefined;
    }

    if (!tab) {
      return {
        ok: false,
        tabId,
        globalEnabled,
        injected: false,
        state: 'tab_missing',
        errorMessage: 'Tab not found.',
      };
    }

    const ownOrigin = this.deps.getExtensionOrigin();
    const elig = evaluateTabEligibility(tab.url, ownOrigin);
    if (!elig.supported) {
      return {
        ok: false,
        tabId,
        url: tab.url,
        globalEnabled,
        injected: false,
        state: elig.reasonCode === 'pending_or_unreadable' ? 'pending_url' : 'unsupported',
        eligibility: elig,
        errorMessage: elig.userMessage,
      };
    }

    // 1. Check if content script is already alive on this tab
    const pinged = await this.tryPingTab(tabId);
    if (pinged) {
      const syncReply = await this.trySendSync(tabId, globalEnabled);
      if (!syncReply?.ok) {
        return {
          ok: false,
          tabId,
          url: tab.url,
          globalEnabled,
          injected: false,
          state: 'sync_failed',
          eligibility: elig,
          status: syncReply?.status,
          errorMessage: 'The content script did not acknowledge the global sync request.',
        };
      }
      return {
        ok: true,
        tabId,
        url: tab.url,
        globalEnabled,
        injected: false,
        state: 'synced',
        eligibility: elig,
        status: syncReply.status,
      };
    }

    // 2. Do not inject content scripts when globally disabled unless explicitly forced
    if (!globalEnabled && !forceInject) {
      return {
        ok: true,
        tabId,
        url: tab.url,
        globalEnabled: false,
        injected: false,
        state: 'disabled_idle',
        eligibility: elig,
      };
    }

    // 3. Re-check eligibility and inject missing script safely
    if (!this.deps.scripting?.executeScript) {
      return {
        ok: false,
        tabId,
        url: tab.url,
        globalEnabled,
        injected: false,
        state: 'scripting_unavailable',
        eligibility: elig,
        errorMessage: 'Browser scripting API is unavailable to auto-recover this tab.',
      };
    }

    try {
      const freshTab = (await this.deps.tabs.get?.(tabId)) ?? tab;
      const freshElig = evaluateTabEligibility(freshTab.url, ownOrigin);
      if (!freshElig.supported) {
        return {
          ok: false,
          tabId,
          url: freshTab.url,
          globalEnabled,
          injected: false,
          state: freshElig.reasonCode === 'pending_or_unreadable' ? 'pending_url' : 'unsupported',
          eligibility: freshElig,
          errorMessage: freshElig.userMessage,
        };
      }

      await this.deps.scripting.executeScript({
        target: { tabId },
        files: this.deps.contentScriptFiles ?? ['content.js'],
      });
    } catch (err) {
      const classified = classifyInjectionError(err, tab.url);
      return {
        ok: false,
        tabId,
        url: tab.url,
        globalEnabled,
        injected: false,
        state:
          classified.reasonCode === 'file_access_denied'
            ? 'file_access_denied'
            : classified.reasonCode === 'script_blocked'
              ? 'unsupported'
              : 'injection_failed',
        eligibility: elig,
        errorMessage: classified.userMessage,
      };
    }

    const syncReply = await this.trySendSync(tabId, globalEnabled);
    if (!syncReply?.ok) {
      return {
        ok: false,
        tabId,
        url: tab.url,
        globalEnabled,
        injected: true,
        state: 'sync_failed',
        eligibility: elig,
        status: syncReply?.status,
        errorMessage: 'The injected content script did not acknowledge the global sync request.',
      };
    }
    return {
      ok: true,
      tabId,
      url: tab.url,
      globalEnabled,
      injected: true,
      state: 'injected_and_synced',
      eligibility: elig,
      status: syncReply.status,
    };
  }

  private async tryPingTab(tabId: number): Promise<boolean> {
    if (!this.deps.tabs.sendMessage) return false;
    try {
      const res = (await this.deps.tabs.sendMessage(tabId, { type: 'PING' })) as
        | { ok?: boolean }
        | undefined;
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  private async trySendSync(
    tabId: number,
    enabled: boolean
  ): Promise<{ ok?: boolean; status?: ExtensionMessage['status'] } | null> {
    if (!this.deps.tabs.sendMessage) return null;
    try {
      const res = (await this.deps.tabs.sendMessage(tabId, {
        type: 'SYNC_GLOBAL_COMPANION',
        enabled,
      })) as { ok?: boolean; status?: ExtensionMessage['status'] } | undefined;
      return res ?? null;
    } catch {
      return null;
    }
  }
}
