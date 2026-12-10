import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as PluginKernel from "@t3tools/shared/pluginKernel";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as Desktop from "./DesktopPluginRuntime.ts";

const calendar = "local.release-calendar";
const builds = "local.build-status";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const homeDirectory = yield* fs.makeTempDirectoryScoped();
  const environment = DesktopEnvironment.layer({
    homeDirectory,
    dirname: homeDirectory,
    appPath: homeDirectory,
    resourcesPath: homeDirectory,
    isPackaged: false,
    platform: "darwin",
    processArch: "arm64",
    appVersion: "1.0.0",
    runningUnderArm64Translation: false,
  }).pipe(Layer.provide(DesktopConfig.layerTest({ T3CODE_HOME: homeDirectory })));
  const services = yield* Layer.build(
    Desktop.layer.pipe(Layer.provideMerge(PluginKernel.layer), Layer.provideMerge(environment)),
  );
  const runtime = Context.get(services, Desktop.DesktopPluginRuntime);
  const { stateDir } = Context.get(services, DesktopEnvironment.DesktopEnvironment);
  const directory = (id: string) => path.join(stateDir, "plugins", id);
  const edit = (id: string, version: string) =>
    fs.writeFileString(
      path.join(directory(id), "desktop.js"),
      `export function activate(host) {
         host.commands.register("version", { run: () => ${JSON.stringify(version)} });
       }`,
    );
  const writeManifest = (directoryId: string, id = directoryId) =>
    fs.writeFileString(
      path.join(directory(directoryId), "plugin.json"),
      JSON.stringify({
        apiVersion: 1,
        id,
        name: id,
        version: "1.0.0",
        entries: { desktop: "desktop.js" },
        permissions: ["desktop:services"],
      }),
    );
  for (const id of [calendar, builds]) {
    yield* fs.makeDirectory(directory(id), { recursive: true });
    yield* writeManifest(id);
    yield* edit(id, "v1");
  }
  // Drive discovery explicitly so the file watcher cannot apply an edit ahead of the request.
  yield* runtime.reload();
  for (const id of [calendar, builds]) yield* runtime.setEnabled({ id, enabled: true });
  return {
    runtime,
    edit,
    writeManifest,
    kernel: Context.get(services, PluginKernel.PluginKernel),
    version: (id: string) =>
      runtime.invoke({ id, method: "version" }).pipe(Effect.map((result) => result.output)),
    remove: (id: string) => fs.remove(directory(id), { recursive: true }),
  };
});

it.effect("reloads only the requested plugin and picks up remaining edits on a full refresh", () =>
  Effect.gen(function* () {
    const { runtime, edit, version } = yield* fixture;
    yield* edit(calendar, "v2");
    yield* edit(builds, "v2");
    yield* runtime.reload({ id: calendar });
    assert.equal(yield* version(calendar), "v2");
    assert.equal(yield* version(builds), "v1");
    yield* runtime.reload();
    assert.equal(yield* version(builds), "v2");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("keeps unrelated generations and removes missing plugins from the snapshot", () =>
  Effect.gen(function* () {
    const { runtime, remove, version } = yield* fixture;
    yield* remove(builds);
    yield* runtime.reload({ id: calendar });
    assert.equal(yield* version(builds), "v1");
    const missing = yield* Effect.flip(runtime.reload({ id: builds }));
    assert.equal(missing.message, "Plugin was not found.");
    assert.isFalse((yield* runtime.list).plugins.some((plugin) => plugin.manifest.id === builds));
    assert.equal(yield* version(calendar), "v1");
    yield* runtime.setEnabled({ id: calendar, enabled: false });
    yield* remove(calendar);
    assert.isEmpty((yield* runtime.reload()).plugins);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("reports a manifest ID mismatch on the requested plugin", () =>
  Effect.gen(function* () {
    const { runtime, writeManifest, version } = yield* fixture;
    yield* writeManifest(calendar, builds);
    const { plugins } = yield* runtime.reload({ id: calendar });
    assert.include(
      plugins.find((plugin) => plugin.manifest.id === calendar)?.error ?? "",
      "must match its directory",
    );
    assert.isUndefined(plugins.find((plugin) => plugin.manifest.id === builds)?.error);
    assert.equal(yield* version(calendar), "v1");
    assert.equal(yield* version(builds), "v1");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("recognizes desktop builtins without reloading local plugins", () =>
  Effect.gen(function* () {
    const { runtime, kernel, edit, version } = yield* fixture;
    const id = "t3.desktop.calendar";
    yield* kernel.registerBuiltin(id, "calendar", Effect.succeed({}));
    yield* edit(builds, "v2");
    const snapshot = yield* runtime.reload({ id });
    assert.equal(snapshot.plugins.find((plugin) => plugin.manifest.id === id)?.source, "builtin");
    yield* runtime.setEnabled({ id, enabled: false });
    assert.equal(yield* version(builds), "v1");
    assert.equal(
      (yield* Effect.flip(runtime.reload({ id: "local.missing" }))).message,
      "Plugin was not found.",
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
