import { expect } from "e2e";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { T3_HOME } from "../e2e.config.ts";
import { environmentId, runPromise, test, WEB } from "./t3.ts";

const pluginId = "local.release-checklist";
const name = "Release checklist";
const command = "Open release checklist";
const exportsByShape = {
  named: `export { activate };
export default function () { throw new Error("The named activate export takes precedence."); }`,
  function: "export default definePlugin(activate);",
  object: `const checklist = {
  revision: "object",
  activate(host: WebPluginHost) { activate(host, this.revision); },
};
export default definePlugin(checklist satisfies WebPluginDefinition);`,
} as const;

function webEntry(shape: keyof typeof exportsByShape) {
  return `import { definePlugin } from "@t3tools/plugin-sdk";
import type { WebPluginDefinition, WebPluginHost } from "@t3tools/plugin-sdk/web";
function activate(host: WebPluginHost, revision = "${shape}") {
  host.routes.register([{
    id: revision, title: "${name}",
    component: () => host.React.createElement("h1", null, "${name} (" + revision + ")"),
  }]);
  host.actions.register([{
    id: "open", title: "${command} (${shape})",
    run: ({ navigate }) => navigate(host.routes.path(revision)),
  }]);
}
${exportsByShape[shape]}
`;
}

test(
  "web plugin actions survive switching the entry export on hot reload",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await t3.project("Release checklist example");
    const environment = await runPromise(environmentId(app.baseUrl ?? ""));
    const fs = await runPromise(FileSystem.FileSystem);
    const path = await runPromise(Path.Path);
    const dir = path.join(T3_HOME, "userdata", "plugins", pluginId);
    const writeEntry = (shape: keyof typeof exportsByShape) =>
      runPromise(fs.writeFileString(path.join(dir, "web.ts"), webEntry(shape)));
    await runPromise(fs.makeDirectory(dir));
    try {
      await writeEntry("named");
      await runPromise(
        fs.writeFileString(
          path.join(dir, "plugin.json"),
          JSON.stringify({
            id: pluginId,
            name,
            apiVersion: 1,
            version: "1.0.0",
            entries: { web: "web.ts" },
            permissions: ["routing", "actions"],
          }),
        ),
      );
      await t3.open(`/settings/plugins?machine=${encodeURIComponent(environment)}`);
      await screen.getByRole("switch", `Enable ${name}`).tap();
      await screen.getByRole("button", `Review access for ${name}`).tap();
      await screen.getByRole("button", `Trust local development of ${name} on this device`).tap();
      await browser.keyboard.press("Escape");

      for (const shape of ["named", "function", "object"] as const) {
        if (shape !== "named") await writeEntry(shape);
        await browser.keyboard.press("ControlOrMeta+k");
        await screen.getByRole("combobox").fill(command);
        const current = screen.getByRole("option", `${command} (${shape})`, { exact: false });
        try {
          await expect(current).toBeVisible();
        } finally {
          await app.screenshot(`${shape}-command`);
        }
        await expect(screen.getByRole("option", command, { exact: false })).toHaveCount(1);
        await current.tap();
        await expect(screen.getByRole("heading", `${name} (${shape})`)).toBeVisible();
      }
    } finally {
      await runPromise(fs.remove(dir, { recursive: true, force: true }));
    }
  },
);
