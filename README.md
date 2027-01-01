<div align="center">

# 🧩 IA marketplace

[Compose a private agent with ia-agent](docs/guide/agent/ia-agent.md) · Preset commands, route precedence and implementation specifications for all nine kits.


**Give your coding agent a method to follow, not a prompt to improvise.**

[![Gates](https://github.com/inventarch/marketplace/actions/workflows/gates.yml/badge.svg?branch=main)](https://github.com/inventarch/marketplace/actions/workflows/gates.yml) [![ia plugin](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Finventarch%2Fmarketplace%2Fmain%2Fplugins%2Fia%2F.claude-plugin%2Fplugin.json&query=%24.version&label=ia%20plugin)](plugins/ia/CHANGELOG.md) [![IA CLI](https://img.shields.io/badge/%40inventarch%2Fcli-3.13.0-blue)](sources.lock.json) [![License](https://img.shields.io/badge/license-Apache--2.0-green)](LICENSE) [![Node](https://img.shields.io/badge/node-22.x-brightgreen)](package.json) [![Hosts](https://img.shields.io/badge/hosts-Claude%20Code%20%C2%B7%20Codex%20%C2%B7%20Antigravity%20%C2%B7%20Gemini%20CLI-8a63d2)](docs/guide/install.md)

[Get started](#-get-started-in-3-steps) · [How it works](#-how-it-works) · [Guide](docs/guide/README.md) · [Changelog](plugins/ia/CHANGELOG.md)

</div>

**Try the workbench.** After enabling `ia@inventarch`, ask “Open the workbench and show what is waiting” in a trusted Codex project. Explore cited work, sources, relationships and setup suggestions before adopting IA. See [installation and verification](docs/guide/install.md#open-the-workbench-before-setup).

---

This is the `inventarch` plugin catalogue. It holds one plugin, **`ia`**, for Claude Code, Codex, Google Antigravity and Gemini CLI. Free, open source (Apache-2.0), no account needed.

## 💡 How it works

You ask for something. The plugin looks up the method your repository chose for that kind of work, and hands it to the agent as a step-by-step packet.

```mermaid
flowchart LR
  A["🙋 You ask<br/>'plan the next task'"]:::you --> B["🛣️ A lane<br/>picks the kind of work"]:::plugin
  B --> C["📦 A kit<br/>supplies the method"]:::kit
  C --> D["📋 A packet<br/>step-by-step instructions"]:::plugin
  D --> E["🤖 The agent<br/>follows only the packet"]:::you

  classDef you fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
  classDef plugin fill:#ede9fe,stroke:#7c3aed,color:#3b0764
  classDef kit fill:#dcfce7,stroke:#16a34a,color:#14532d
```

## 🛣️ Three lanes

| | Lane | Use it to | Default method kit |
| :-: | --- | --- | --- |
| 🗂️ | **Work** `ia:work` | Plan, start, decide, hand off and close tasks | `ia-method` |
| 📚 | **Knowledge** `ia:knowledge` | Find, explain, file and keep documents up to date | `ia-kb` |
| 🚀 | **Delivery** `ia:delivery` | Understand, design, change, review and ship | `ia-authoring` |

You don't pick the lane yourself. Ask in plain words and the agent picks it.

## ⚡ Get started in 3 steps

**1. Install the plugin**

```sh
# Claude Code
claude plugin marketplace add inventarch/marketplace
claude plugin install ia@inventarch

# Codex
codex plugin marketplace add inventarch/marketplace
codex plugin add ia@inventarch
```

**2. Set up your repository.** Run `/ia:init`. It turns the folder into an IA workspace and offers to add the three default kits.

For a hosted workspace, ask your agent to “Set up this project with InventArch and connect it to my organization.” Follow the link from the agent and choose your organization in your browser. You need to be a member of it already. The plugin registers the workstation and installs the public Work, Knowledge and Delivery kits. InventArch starts new organizations.

**3. Ask for work.** For example: "plan the next task", "where is the auth decision documented?", "review this change".

> [!TIP]
> Something not working? Run `/ia:doctor`. It explains what is missing and gives the command that fixes it.

Using Google Antigravity, Gemini CLI or GitHub Copilot, or setting this up for a team? See [Install and host support](docs/guide/install.md).

## 🔒 Safe by default

- 👀 **Nothing changes without a preview.** The kit and setup commands show you what they will do first, and act only when you add `--apply` or confirm.
- 🛡️ **Only trusted kits run code.** A kit from an unknown publisher, or one whose files were changed after release, is treated as plain data.
- 🙈 **No secrets touched.** The session start-up hook never reads credentials and never downloads anything. It writes only which server your kits come from, when you pick another one.

## 📖 The guide

| | Page | Read it to learn |
| :-: | --- | --- |
| 🗺️ | [Overview](docs/guide/README.md) | The whole system on one page, and a glossary |
| 🔌 | [Install and host support](docs/guide/install.md) | Setup in each host and for a team |
| 🛣️ | [Lanes, the door and the packet](docs/guide/lanes-and-packets.md) | How a request becomes step-by-step instructions |
| 📦 | [Kits](docs/guide/kits.md) | What a kit is and how to add one |
| 🪝 | [Hooks, handlers and kit trust](docs/guide/hooks-and-trust.md) | What runs automatically, and what is allowed to |
| 🔑 | [Account, design service and delegation](docs/guide/account-and-services.md) | Optional extras: sign-in, hosted design, other models |
| 📏 | [Method reports](docs/guide/method-reports.md) | Checks that a task is safe to start and properly finished |
| 🛠️ | [Maintaining this repository](docs/guide/maintaining.md) | For contributors: layout, checks and releases |

## 🧰 What's in the box

- **1 plugin**, `ia`, with three lanes, three setup commands (`/ia:init`, `/ia:doctor`, `/ia:delegate`) and four helper agents.
- **10 public kits**: three lane defaults (`ia-method`, `ia-kb`, `ia-authoring`), one pure-`.ia` checkpoint dispatch base kit (`ia-dispatch`), one operating law for repositories several agent teams share (`ia-repo-law`) and five vocabulary kits (`ia-approval`, `ia-repo`, `ia-slack-base`, `ia-design-base`, `ia-product-base`). See [Kits](docs/guide/kits.md).

## 🩺 Troubleshooting

### Coexisting with the CLI-rendered plugin

`ia host claude --user` (IA CLI 3.4.x) installs its own copy of `ia@inventarch` under the same catalogue name, `inventarch`. Remove it before adding this catalogue:

```sh
claude plugin marketplace remove inventarch
claude plugin marketplace add inventarch/marketplace
claude plugin install ia@inventarch
```

`/ia:doctor` spots the duplicate and offers these steps.

## 🤝 Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md). You need Python 3.11+ and Node 22.22.x; run `npm ci` once per checkout. Open work is in the [issues](https://github.com/inventarch/marketplace/issues). Report security problems privately ([SECURITY.md](SECURITY.md)); ask questions as [SUPPORT.md](SUPPORT.md) describes.

## 📄 License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution.
