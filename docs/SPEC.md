# Guild-Navigator — product specification

Status: proposed v0.1, 2026-12-24. Requirements below define intended product behavior, not implemented features. Milestone ordering is in `../PLANS.md`.

## Goal and boundaries

The owner should be able to supervise software development from a phone with the same confidence as from a computer. Guild-Navigator is a control plane for existing coding harnesses, private by default, initially self-hosted on one Mac. Agents continue on the host when the client disconnects. The user owns all high-impact decisions. Success means completing real tasks with reviewable evidence while away from the desk, not maximizing agent count.

Non-goals for the first releases: replacing Codex/OpenCode, implementing LLM inference or a router, building a full IDE, Telegram/WhatsApp integration, Kubernetes, public SaaS, multi-tenant identity, automatic merge/deploy, arbitrary remote shell, arbitrary plugin marketplace. Native iOS is optional later; mobile web is the initial client. FreeFlow may become a provider integration, not a prerequisite.

## Operator experience

| ID | Workspace | Required behavior |
|---|---|---|
| F01 | Overview | Show host connectivity/freshness, active tasks, pending decisions and verified failures; distinguish unknown from idle. |
| F02 | Projects | Register approved existing local Git roots, list branches and tasks, choose a task and inspect its workspace. |
| F03 | Sessions | Create, select, prompt, stream, interrupt and resume native sessions; show agent/model, repo/worktree, activity, errors and capability limitations. Desktop and mobile clients share state. |
| F04 | Inbox | Show actionable permission requests, failed validation, reviews, blockers and completion evidence; approve/deny exactly scoped requests. |
| F05 | Review | Inspect changed files and diffs, test results, commit SHA and PR/check links. Preserve distinction between an agent summary and observed evidence. |
| F06 | Tasks | Describe objective, scope and acceptance criteria; queue, assign, block, cancel or retry tasks; create isolated worktrees and show ownership. |
| F07 | Workflows | Execute versioned sequences of deterministic checks and agent steps, with gates, bounded retries, dependencies, explicit handoffs and user overrides. |
| F08 | Agents | Select a harness/profile per task; expose available models/providers and supported operations without inventing parity. Show recorded usage when reported by the harness. |
| F09 | Hosts | Show execution-host health and capabilities. Later register independent workers, with explicit trust, platform and project affinity. |
| F10 | Previews | In M1 inspect authenticated static HTML screenshots, browser errors and recorded interactions. Broader artifacts, live application previews and a read-only file browser come later. A general editor/terminal is optional and requires separate security design. |

Phone navigation starts with Overview, Projects/Sessions and Inbox. Add Workflows and Agents as they become functional. No hidden critical actions or desktop-only acceptance gates. A session view has a persistent context header, readable activity timeline, prompt composer, stop button and clear approval state. Show summaries with expandable evidence instead of overwhelming the user with raw tokens. Support a narrow viewport (~390 CSS px), keyboard access and touch targets. Only expose controls backed by real capabilities.

## Core objects and ownership

| Object | Purpose |
|---|---|
| Project | Canonical registered Git root, policy, host and configured validation commands. |
| Task | Durable objective, acceptance, dependencies, owner, workflow version and status. May exist before any session. |
| Workspace | Project, host, canonical path, branch/base SHA, ownership and dirty state. Not a security sandbox. |
| Session | Harness-native identifier + local ID, task/workspace, provider/model, capabilities, lifecycle and recovery metadata. |
| Run | One attempt at a task or workflow step, with timestamps, budget, outcome and evidence refs. |
| Event | Sequenced, durable record of actor, source, type, scope and correlation ID. Secret-safe payload. |
| Approval | Exact action/parameters or digest, native request ID, expiry, decision and actor. |
| Evidence | Provenance, run, command/check ID, exit/result, source SHA where applicable, artifact link and timestamp. |

Only introduce objects as needed for the active milestone. Do not duplicate the harness's conversation store unnecessarily. Persist the UI-relevant event projection and IDs needed for recovery. A task may contain many sessions/runs; a resumed native session is not the same as a new task or a cross-harness handoff.

## Lifecycle and orchestration rules

Task states: queued, blocked, running, awaiting_input, validating, review_ready, done, failed, cancelled, interrupted. A successful agent turn is not task acceptance. Session and run state are distinct from task state (e.g. native session idle while task awaits CI). Persist transitions with their evidence; invalid transitions fail rather than silently overwrite state. On restart, reconcile actual processes/native sessions/workspaces and mark unresolved operations interrupted or unknown. Do not relaunch a mutation automatically unless safe/idempotent.

Each task normally owns a dedicated branch and worktree from a recorded base SHA. No concurrent writers in a worktree. Parallel work must use separate worktrees. Cleanup is explicit and refuses dirty or unmerged work by default. A task may hand off to another agent using a structured packet: objective, repository/branch/SHA, scope, decisions, changed files, validation and pending work. Never claim to transplant hidden model context. Native subagents can be surfaced when the harness supports them; Guild-Navigator-level child tasks have separate IDs, permissions, budgets and evidence.

Workflow steps are human/agent/deterministic/external gates. Start with one built-in feature workflow; add configurable versioned templates once execution is proven. Dependencies must be acyclic; retry edges must be bounded and distinct from dependency edges. Run a fixed maximum number of local and CI repairs (initial proposal: 2 each, configurable within policy), then route to Inbox. Never change tests or branch rules simply to pass. Reviewers receive the patch and original acceptance criteria, not permission to self-approve. Human acceptance is required before merge/deploy (merge/deploy are initially outside Guild-Navigator).

## Harness integration

Use Codex App Server for the first slice: structured thread and turn operations, events, approvals. Validate its installed version, supported sandbox settings, native recovery and error handling. Use OpenCode's current documented server/client interface for the second adapter; verify its version-specific API rather than assuming old SDK examples are current. ACP is a later interoperability option; negotiate protocol versions and capabilities, including session recovery and permission semantics. Do not assume one shared API can expose all features. Avoid terminal scraping as the primary integration.

A minimal adapter boundary should cover start/attach (if supported), send, stream, cancel, permission response, status/reconcile and capability discovery. Preserve native identifiers and correlation. Model/provider selection uses the harness's supported configuration; unsupported model/tool combinations are disabled with a reason. Never silently substitute paid inference or switch providers mid-task without policy. FreeFlow integration only after the actual model/tool protocol and data handling are verified.

## GitHub and CI loop

Explicitly connect a permitted personal repository, map a task to branch and PR, read checks and workflow runs for the current PR head SHA, and show results. Poll first with rate-limit backoff; later consider verified webhooks. Deduplicate observations and repair launches using repository/PR/head/check identity plus observed failure signature. A rerun may have a new run attempt; use authoritative current statuses. Unknown, missing, stale or pending required checks must not become green. Required check policy is configured/verified; no assumption that all observed jobs are required. Repair tasks use redacted, bounded evidence and the owning workspace; stale repairs are stopped/reconciled on head changes. Never grant a log, comment or issue authority to change policy. Opening/updating PRs and pushing require authorized repository-scoped writes. Do not merge automatically.

## Architecture starting hypothesis (not a mandate)

Single self-hosted service, responsive React/TypeScript web client, Node/Fastify API, SQLite for durable state, HTTP for commands + SSE with event cursor/replay for updates. Use the smallest dependency set after M0. Local harness processes, existing credentials and Git tooling. Start on macOS, with Tailscale Serve for private HTTPS; no Funnel or public webhook endpoint initially. A Mac must remain awake/online; offline client state must be explicit, not simulated. Remote Linux workers, launchd startup, Web Push and native apps are later capabilities. Do not add a queue broker, microservices or distributed database without measured need.

## Security and reliability baseline

Authentication is required before remote access. Prefer private tailnet + explicit app-level session and server-side authorization. Restrict origins/CSRF; credentials never live in browser localStorage or logs. Validate registered roots and all derived paths, including symlinks; never build shell commands from arbitrary user text. Native agent sandbox and permission boundaries are mandatory for write execution. Do not promise worktree isolation is sufficient for hostile code. Disposable sandbox or dedicated OS account is required for untrusted repos, and corporate code is excluded from initial tests. No insecure fallback on missing auth or capability. Persist durable events/approval state, redact secrets and restrict log/artifact retention; back up data and test recovery before relying on it.

## M1 visual verification

The owner selects a self-contained HTML file from the registered worktree. Guild-Navigator independently renders the captured bytes in disposable sandboxed Chromium contexts at mobile and desktop sizes. The coding harness keeps its own sandbox. No remote URL input, application hosting, arbitrary test scripts or AI assessment.

Record the Git head, artifact digest, time, browser version, viewport, screenshots, errors and whether pressing the first visible enabled button changed visible text. Distinguish skipped checks, errors, unchanged text and stale captures. A changed page or a clean render alone never implies acceptance. An owner can inspect evidence, send feedback in the session, and verify a revision.

Only authenticated owners may read captures. Generated content must have no access to the owner session, service APIs, host files or network. Serve only inert image evidence to clients. Any future live preview needs separate origin and credential isolation, scoped access and egress controls.

## Product validation

- M1: start a real session from Android or iPad and repeat on the Mac, observe streaming, approve/deny a safe test action, cancel and resume; refresh and reconnect without losing acknowledged events. Verify unauthorized requests are rejected and network access is private. Inspect real diff and observed test outcome. Review both visual captures, report a change and recheck the revision on the device.
- M2: two agents run on separate tasks/worktrees while mobile switches between them; no cross-task mutation or silent duplicate run. Recover from host restart and show blocked/unknown correctly.
- M3: one disposable PR intentionally fails CI, triggers exactly one authorized bounded repair, gets a new SHA and passes required checks, then reaches human review. Failure to fix escalates rather than looping forever.
- M4+: custom workflows, handoffs and multiple hosts prove value with real tasks before generalizing further.

Measure observed time to first useful action, reconnect/recovery correctness, feedback loop completion, duplicate repair count and manual interventions. Avoid invented SLOs; establish baselines first.
