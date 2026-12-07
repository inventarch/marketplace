# 🧩 IA marketplace · the public InventArch plugin catalogue

[![Gates](https://github.com/inventarch/marketplace/actions/workflows/gates.yml/badge.svg?branch=main)](https://github.com/inventarch/marketplace/actions/workflows/gates.yml) [![ia plugin](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Finventarch%2Fmarketplace%2Fmain%2Fplugins%2Fia%2F.claude-plugin%2Fplugin.json&query=%24.version&label=ia%20plugin)](plugins/ia/CHANGELOG.md) [![IA CLI](https://img.shields.io/badge/%40inventarch%2Fcli-3.11.0-blue)](sources.lock.json) [![License](https://img.shields.io/badge/license-Apache--2.0-green)](LICENSE) [![Node](https://img.shields.io/badge/node-22.x-brightgreen)](package.json) [![Hosts](https://img.shields.io/badge/hosts-Claude%20Code%20%C2%B7%20Codex%20%C2%B7%20Antigravity%20%C2%B7%20Gemini%20CLI-8a63d2)](docs/guide/install.md)

This repository is the plugin catalogue `inventarch`. It ships one plugin, **`ia`**, for Claude Code, Codex, Google Antigravity and Gemini CLI. The plugin gives a coding agent three lanes, Work, Knowledge and Delivery. Each lane fetches the method your repository binds and hands it to the agent as one JSON packet to follow, instead of a prompt the agent improvises.

The catalogue also carries eight public kits: the three lane defaults (`ia-method`, `ia-kb`, `ia-authoring`) and five base vocabulary kits (`ia-approval`, `ia-repo`, `ia-slack-base`, `ia-design-base`, `ia-product-base`). Everything here is Apache-2.0 and needs no account.

## How it works

```mermaid
flowchart LR
  Ask["You ask the agent<br/>for a task, a document or a change"] --> Lane["A lane picks a key<br/>(work.task, knowledge.find,<br/>delivery.review ...)"]
  Lane --> Door["The IA door looks up the kit<br/>.ia/bindings.json binds to that key"]
  Door --> Packet["It returns a packet:<br/>instructions, rules, role,<br/>checks to run"]
  Packet --> Agent["The agent follows only the packet<br/>and cites its evidence"]
```

- **Methods are kits, not prompts.** A kit is a versioned, released set of IA records. You bind it to lane keys in `.ia/bindings.json`, and upgrading or rebinding it is one previewed command.
- **Only trusted kits run code.** A kit may run a handler, an on-write check or a check only when its publisher is on the plugin's fixed list and its files match the release it recorded. Any other kit is data only.
- **Writes preview first.** Every `kit.mjs` verb that writes previews until you pass `--apply` (the legacy `adopt` verb applies unless `--dry-run`). The session hook is read-only: it reads no credentials and never fetches.

## Quick start

Claude Code:

```sh
claude plugin marketplace add inventarch/marketplace
claude plugin install ia@inventarch
```

Codex:

```sh
codex plugin marketplace add inventarch/marketplace
codex plugin add ia@inventarch
```

Then, in a repository, run `/ia:init`. It sets the repository up as an IA workspace and offers to bind the three default kits. After that, ask the agent for work and it picks the lane. `/ia:doctor` explains anything that is unconfigured or refused.

Google Antigravity, Gemini CLI, GitHub Copilot, team setup and the first-run network requirement are covered in [Install and host support](docs/guide/install.md).

### Coexisting with the CLI-rendered plugin

`ia host claude --user` (IA CLI 3.4.x) renders its own `ia@inventarch` plugin into `~/.ia/claude/marketplace` and registers it under the same catalogue name, `inventarch`. Until a CLI release makes `ia host` install from this catalogue instead, remove that registration first:

```sh
claude plugin marketplace remove inventarch
claude plugin marketplace add inventarch/marketplace
claude plugin install ia@inventarch
```

`/ia:doctor` detects two plugins named `ia` and offers these steps.

## Documentation

| Page | What it covers |
| --- | --- |
| [Install and host support](docs/guide/install.md) | Installing in each host, what each host loads, setting up a repository and a team |
| [Lanes, the door and the packet](docs/guide/lanes-and-packets.md) | How a request becomes a packet: bindings, scope keys, task pins, the packet's fields, checks and refusals |
| [Kits](docs/guide/kits.md) | The eight kits, kit anatomy, where kits are found, the `kit.mjs` verbs, installing and binding, naming, and the custody model |
| [Hooks, handlers and kit trust](docs/guide/hooks-and-trust.md) | The session bootstrap, kit handlers, the trust rule and governed repositories |
| [Account, design service and delegation](docs/guide/account-and-services.md) | The InventArch account connector, licensed kits, the hosted design stage and `/ia:delegate` |
| [Method reports](docs/guide/method-reports.md) | The ceiling, exit evidence, the advisory hook and the method gate |
| [Maintaining this repository](docs/guide/maintaining.md) | Layout, how kit sources become what ships, the gates and the release flow |

The [guide index](docs/guide/README.md) has a one-page diagram of the whole system and a glossary. Deeper references: [docs/hosts.md](docs/hosts.md), [kits/README.md](kits/README.md), [plugins/ia/README.md](plugins/ia/README.md), [releases/README.md](releases/README.md), [docs/decisions.md](docs/decisions.md) and the [changelog](plugins/ia/CHANGELOG.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) first. You need Python 3.11+ and Node 22.22.x; run `npm ci` once per checkout to install the gates' tools and Git hooks. Open work is in the [GitHub issues](https://github.com/inventarch/marketplace/issues). [Security reports](SECURITY.md) go to the maintainers privately, and [SUPPORT.md](SUPPORT.md) says where to ask a question.

## License

The IA marketplace is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution.
