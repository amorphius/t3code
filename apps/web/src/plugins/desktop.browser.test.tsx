import type { PluginSnapshot } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, render, stubGlobal } from "../../test/render";
import { reloadDesktopPlugins, useDesktopPlugins } from "./desktop";

function Inventory() {
  const { snapshot } = useDesktopPlugins();
  const plugin = snapshot?.plugins[0];
  return <output>{plugin?.error ?? plugin?.status}</output>;
}

it("keeps the latest desktop inventory across saves, a pending reload and reopening", async () => {
  const plugin = {
    manifest: { id: "local.alert", name: "Build Alert", apiVersion: 1, version: "1.0.0" },
    source: "local",
    enabled: true,
    status: "active",
    revision: 1,
  } as const;
  const active = { revision: 1, plugins: [plugin] } satisfies PluginSnapshot;
  const failed = { revision: 1, plugins: [{ ...plugin, error: "Entry missing" }] };
  let current: PluginSnapshot = failed;
  const initial = Promise.withResolvers<PluginSnapshot>();
  const manual = Promise.withResolvers<PluginSnapshot>();
  const changes = new EventTarget();
  const list = vi.fn(async () => current).mockReturnValueOnce(initial.promise);
  using _bridge = stubGlobal("desktopBridge", {
    plugins: {
      list,
      reload: () => manual.promise,
      onChanged: (listener: () => void) => {
        changes.addEventListener("change", listener);
        return () => changes.removeEventListener("change", listener);
      },
    },
  });
  await using screen = await render(<Inventory />);
  await act(async () => {
    changes.dispatchEvent(new Event("change"));
    initial.resolve(active);
    await initial.promise;
  });
  await expect.element(screen.getByRole("status")).toHaveTextContent("Entry missing");

  await act(async () => {
    const reloading = reloadDesktopPlugins(plugin.manifest.id);
    current = active;
    changes.dispatchEvent(new Event("change"));
    manual.resolve(failed);
    await reloading;
  });
  await expect.element(screen.getByRole("status")).toHaveTextContent("active");

  await screen.rerender(<></>);
  current = failed;
  const reads = list.mock.calls.length;
  changes.dispatchEvent(new Event("change"));
  expect(list).toHaveBeenCalledTimes(reads);
  await screen.rerender(<Inventory />);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Entry missing");
});
