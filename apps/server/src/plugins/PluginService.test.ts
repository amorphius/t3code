import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { PluginManifest } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { ProviderDriverCatalogLive } from "../provider/ProviderDriverCatalog.ts";
import * as PluginCatalog from "./PluginCatalog.ts";
import * as PluginKernel from "./PluginKernel.ts";
import * as PluginService from "./PluginService.ts";

const configLayer = ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-plugin-service-test-",
}).pipe(Layer.provideMerge(NodeServices.layer), Layer.provideMerge(NodeCrypto.layer));
const pluginServiceLayer = PluginService.layer.pipe(
  Layer.provide(PluginCatalog.layer),
  Layer.provide(ProviderDriverCatalogLive),
  Layer.provide(PluginKernel.layer),
);
const manifest: PluginManifest = {
  id: "local.valid",
  apiVersion: 1,
  name: "Valid",
  version: "1.0.0",
};

it.effect("discovers plugins beside a directory whose name is not a plugin id", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const plugins = path.join(stateDir, "plugins");
    // Finder names a new directory "untitled folder" before the author renames it.
    yield* fs.makeDirectory(path.join(plugins, "untitled folder"), { recursive: true });
    yield* fs.makeDirectory(path.join(plugins, manifest.id));
    yield* fs.writeFileString(
      path.join(plugins, manifest.id, "plugin.json"),
      JSON.stringify(manifest),
    );
    const snapshot = yield* Effect.gen(function* () {
      const service = yield* PluginService.PluginService;
      return yield* service.list();
    }).pipe(Effect.provide(pluginServiceLayer));
    assert.deepEqual(
      snapshot.plugins
        .filter((plugin) => plugin.source !== "builtin")
        .map((plugin) => plugin.manifest.id),
      [manifest.id],
    );
  }).pipe(Effect.provide(configLayer)),
);

it.effect("removes the generation folders a crashed server left behind", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const leftover = path.join(stateDir, "plugin-generations", `${manifest.id}-1765391000001`);
    yield* fs.makeDirectory(leftover, { recursive: true });
    yield* fs.writeFileString(path.join(leftover, "plugin.json"), JSON.stringify(manifest));
    yield* PluginService.PluginService.pipe(Effect.provide(pluginServiceLayer));
    assert.isFalse(yield* fs.exists(leftover));
  }).pipe(Effect.provide(configLayer)),
);
