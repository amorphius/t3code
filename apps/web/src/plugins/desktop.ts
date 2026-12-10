import type { DesktopBridge, PluginSnapshot } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { pluginSharedState } from "./features";

interface DesktopPluginState {
  readonly snapshot: PluginSnapshot | null;
  readonly error: string | null;
  readonly pending: string | null;
}
const state = pluginSharedState("desktop-plugin-management", () => ({
  value: { snapshot: null, error: null, pending: null } as DesktopPluginState,
  listeners: new Set<() => void>(),
  stopWatching: undefined as (() => void) | undefined,
  requestedSnapshot: null as symbol | null,
}));
const subscribe = (listener: () => void) => {
  state.listeners.add(listener);
  if (state.listeners.size === 1) {
    state.stopWatching = window.desktopBridge?.plugins?.onChanged?.(readSnapshot);
    void readSnapshot();
  }
  return () => {
    state.listeners.delete(listener);
    if (state.listeners.size === 0) {
      state.stopWatching?.();
      state.stopWatching = undefined;
      state.requestedSnapshot = null;
    }
  };
};
const publish = (value: DesktopPluginState) => {
  state.value = value;
  for (const listener of state.listeners) listener();
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function readSnapshot() {
  const bridge = window.desktopBridge?.plugins;
  if (!bridge) return;
  const request = Symbol();
  state.requestedSnapshot = request;
  if (state.value.pending !== null) return;
  try {
    const snapshot = await bridge.list();
    if (state.requestedSnapshot === request) {
      publish({ ...state.value, snapshot, error: state.value.snapshot ? state.value.error : null });
    }
  } catch (error) {
    if (state.requestedSnapshot === request && !state.value.snapshot) {
      publish({ ...state.value, error: errorMessage(error) });
    }
  }
}

async function update(
  id: string,
  run: (bridge: NonNullable<DesktopBridge["plugins"]>) => Promise<PluginSnapshot>,
) {
  const bridge = window.desktopBridge?.plugins;
  if (!bridge || state.value.pending !== null) return;
  state.requestedSnapshot = null;
  publish({ ...state.value, pending: id, error: null });
  try {
    const snapshot = await run(bridge);
    publish({ snapshot, pending: null, error: null });
  } catch (error) {
    publish({
      ...state.value,
      pending: null,
      error: errorMessage(error),
    });
  }
  if (state.requestedSnapshot !== null) await readSnapshot();
}

export const reloadDesktopPlugins = (id?: string) =>
  update(id ?? "refresh", (bridge) => bridge.reload(id === undefined ? {} : { id }));
export const setDesktopPluginEnabled = (id: string, enabled: boolean) =>
  update(id, (bridge) => bridge.setEnabled({ id, enabled }));

/** Settings and recovery share snapshots from the real desktop management bridge. */
export function useDesktopPlugins() {
  const value = useSyncExternalStore(
    subscribe,
    () => state.value,
    () => state.value,
  );
  const available = window.desktopBridge?.plugins !== undefined;
  return { ...value, available };
}
