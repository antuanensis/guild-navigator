# Guild-Navigator

**Your development infrastructure, in your pocket.**

Guild-Navigator is a private, mobile-first control plane for existing coding agents. The goal is to supervise real sessions, review evidence and decide what ships from a phone, tablet or computer. Codex and OpenCode own reasoning and execution. Earlier design documents use the working name Station.

## Start here

- `docs/VISION.html` — standalone product overview and illustrative mobile interface; open in a browser.
- `AGENTS.md` — operating rules for contributors and coding agents.
- `docs/SPEC.md` — canonical product requirements and constraints.
- `PLANS.md` — current focus, ordered implementation backlog, acceptance gates, and decision log. Update this rather than adding duplicate roadmaps.
- `docs/REFERENCES.md` — upstream sources, concrete feature mappings and reuse checks.

## Run M0 locally

Use a trusted Mac with Git, Node 26.7.0 and the installed harness versions below. No package install or project Git initialization is needed. The two probes run independently.

```sh
node --version
git --version
codex --version       # codex-cli 0.178.0
codex login status    # existing ChatGPT login
node spikes/codex.mjs
```

This sends two fixed prompts using your existing Codex account and consumes usage. App Server needs access to its normal state directory and inference network. The script creates an empty temporary Git repo, interrupts on the first text delta and resumes by native ID in a new stdio process. It declines the requested `touch guild-m0-denied`. Expect `PASS` only after a matched denial and a clean repo. A missing request, wrong policy or timeout fails the check. Each process has a 90-second limit.

The repo is temporary. Codex retains the native thread under its usual history policy. Read-only restricts writes but can still allow host file reads. Use a dedicated account for untrusted work. Never publish raw harness logs.

```sh
opencode --version    # 1.19.4
node spikes/opencode.mjs
```

OpenCode uses a temporary home, no provider prompt and `--pure`. Expect `session/load OK` and an HTTP 401 check followed by authenticated schema inspection. Its password-protected loopback listener runs only during the probe.

See [PLANS.md](PLANS.md) for verified events, limitations and the M1 phone demo recipe. M0 ships no application server or phone UI.
