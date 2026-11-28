# Codex host smoke reports

The November 8 and 9 reports used the same Codex CLI 0.164.0 executable as the November 28 requalification. The original filenames named upcoming releases. Each November 28 run installed from the clean release tag.

| Release | Original checkout and installed version | Clean tagged checkout and installed version |
| --- | --- | --- |
| 1.4.0 | `efca9659`, plugin 1.3.0. [Original report](codex-ia-1.4.0.json) | `8f32d9fb`, plugin 1.4.0. [Requalified report](codex-ia-1.4.0-requalified.json) |
| 1.5.0 | `1baaea62`, plugin 1.4.0, before the last CLI launcher change. [Original report](codex-ia-1.5.0.json) | `e1af262a`, plugin 1.5.0. [Requalified report](codex-ia-1.5.0-requalified.json) |

Each tagged run matched the installed manifest and host guide, loaded six skills and listed 20 IA door tools. The historical tool's stock verification label says zero MCP servers. Its measured `mcpServers` field is 1 and its `doorTools` list names the tools. The reports cover Codex discovery and installation.

For a release receipt, run `node tools/smoke-codex.mjs --codex <executable> --report docs/smoke/codex-<plugin>-<version>.json` on the release checkout. The current tool verifies the version in a release filename against the plugin manifest and checks the version Codex installed. Other output names can be used for local checks.

