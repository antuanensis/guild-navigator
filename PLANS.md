# Guild-Navigator — implementation plan

**M0 passed and the owner approved it on 2026-12-24.** **M1 is active.** Android access through Tailscale and remote execution are partial evidence. The revised gate includes visual verification and feedback. [Run the probes](README.md#run-m0-locally) or inspect [evidence and blockers](#evidence-and-blockers).

## M0 — Establish the real integration boundary

- [x] M0.1 — Inspect local toolchain, authentication availability and disposable Git setup.
- [x] M0.2 — [Review five pinned implementations, licenses and Stripe’s feedback loop](docs/REFERENCES.md#m0-source-review). Build a narrow service. No fork or imported code.
- [x] M0.3 — Prove live Codex streaming, interruption, process restart, native resume, command denial and invalid-ID handling.
- [x] M0.4 — Probe installed OpenCode HTTP and ACP capabilities. Defer provider execution to M2.
- [x] M0.5 — Select the M1 boundary and manual validation sequence below.

## M1 — One real session, anywhere (F01–F05, F08–F10)

Delegate a frontend task, implement it in one Codex session, verify it independently, inspect the result on mobile and send feedback.

- [x] M1.1 — Minimal application shell, durable store and server-side authorization; local project registration, validated canonical root and safe disposable worktree. No open shell endpoint. (R02, R04)
- [x] M1.2 — Native Codex adapter with session ID mapping, events, prompt, stop, permission requests and resume; persist acknowledged events and recovery state. Explicit capability and disconnected/unknown state. (R01, R04, R07)
- [x] M1.3 — Mobile-first Overview, project/session view and Inbox; readable stream, touch-friendly composer, pending approvals, stop and diff/test evidence. Desktop uses the same service. (R01, R02)
- [ ] M1.4 — Private HTTPS on a tailnet with app authentication, origin/CSRF checks and allowlisted owner access. Verify an unauthorized client cannot read or execute anything; do not expose via Funnel. Document Mac sleep/network constraints. (R10)
- [x] M1.5 — Reconnect with cursor/replay, idempotent commands, stale approval rejection, safe recovery after service crash; show unresolved runs instead of blindly rerunning. (R01, R04, R05)
- [x] M1.6 — Real end-to-end demo and focused regression tests; make actual setup and run commands discoverable in README.
- [x] M1.7 — Bring forward self-contained HTML verification from M5.4. Capture mobile and desktop screenshots, errors and a bounded interaction. Authenticate evidence, mark stale results and investigate preview isolation.
- [ ] M1.8 — Exercise the feedback loop on real hardware. Cover PATH, cross-site navigation and access denial.

**Gate:** on Android or iPad, create a real task/session against a test repo, approve or deny a harmless request, follow actual code changes, interrupt/resume, refresh/reconnect and review a real diff and test result. Inspect both viewport captures and the interaction result, send a concrete revision, then verify the changed page again. Repeat from Mac. Demonstrate denial of unauthorized access including screenshots. If a physical device or permissions are unavailable, gate remains open.

## M2 — Tasks, worktrees, multiple harnesses (F02–F06, F08)

- [ ] M2.1 — Durable task objectives, acceptance criteria, lifecycle, queue and task-to-session ownership; present active/blocked/ready work on the project screen. (R03, R05)
- [ ] M2.2 — Managed worktrees with recorded base SHA, one writer, explicit cleanup, dirty-state guard and parallel execution limits. Use real Git fixtures to test collisions and cleanup. (R02, R04, R05)
- [ ] M2.3 — OpenCode adapter using verified official API, expose per-harness capabilities and profile/model selection. Validate existing provider auth; support no arbitrary secret entry in browser. (R08, R09)
- [ ] M2.4 — Multiple sessions/projects and safe switching. Import or attach native sessions only if supported, otherwise provide explicit resume/handoff. (R01, R04)
- [ ] M2.5 — Restart reconciliation, bounded queue, per-project permissions, emergency stop and independent task handoff packet. (R03, R05)

**Gate:** two simultaneous tasks on distinct worktrees (Codex and OpenCode), correct session recovery, no cross-task writes through Station and no duplicate launch after restart. A failed/interrupted task remains visible and recoverable.

## M3 — Evidence-driven GitHub feedback loop (F04–F07)

- [ ] M3.1 — GitHub repo-scoped connection; map task/branch/PR/SHA, read checks and workflow runs, backoff/rate limits. Poll before adding webhooks. (R11)
- [ ] M3.2 — Built-in feature pipeline: implement → configured local checks → independent review → authorized push/PR → CI → human acceptance. Local checks run as explicit approved commands, not model suggestions. (R02, R05, R06)
- [ ] M3.3 — CI failure handling: bounded/redacted log evidence, deduplication by repo/PR/head/check/failure, repair routed to owner, stale SHA handling, finite retry budget; escalation on exhaustion. (R02, R06, R11)
- [ ] M3.4 — Mobile review: diff, review findings, actual test exit status, required checks and links; request changes or accept for manual merge. Reject missing/stale checks. (R01, R02)
- [ ] M3.5 — Disposable test PR demo: deliberate failure, authorized fix, fresh SHA, successful CI and human review. Exercise duplicate/stale results and exhausted retries. (R06, R11)

**Gate:** complete a real PR feedback loop without touching production repositories, no duplicate repair, correct head SHA, and no autonomous merge or deployment.

## M4 — Workflows and agent collaboration (F06–F08)

- [ ] M4.1 — Versioned declarative workflow templates for human, agent, deterministic and external gates. Validate cycles, permissions, timeouts and retry budgets. Start with a simple configuration UI rather than a graph editor. (R03, R05, R06)
- [ ] M4.2 — Independent reviewer/architect/worker profiles, child tasks and explicit handoff packets; scoped delegation with provenance and no self-approval. (R03, R06, R12)
- [ ] M4.3 — Pause, redirect, replace agent, approve/reject, cancel and retry at explicit boundaries; workflow history remains auditable. (R03, R05)
- [ ] M4.4 — Provider profiles and capability/usage display. Pilot FreeFlow only against a verified harness protocol and tool-capable model; opt-in cost/fallback policy. (R08–R09)

**Gate:** one complex task uses independent agent contexts and a configurable pipeline, with a successful bounded repair and human acceptance. No hidden handoff or provider substitution.

## M5 — Distributed personal infrastructure (F09–F10)

- [ ] M5.1 — Host registration, authenticated worker identity, capability/OS affinity, leases and reconciliation; Mac for Xcode, Linux for compatible projects. (R05, R12)
- [ ] M5.2 — Reliable background startup, backups/restore, health and resource limits; demonstrate host loss without false completion. (R12)
- [ ] M5.3 — Inbox notifications with minimal secret-safe content; validate iOS PWA support and actual notification delivery before promising it. (R01)
- [ ] M5.4 — Broader file viewing and isolated live application previews beyond the static HTML evidence in M1. (R02, R03)
- [ ] M5.5 — Evaluate native iOS, terminal/editor, graph UI, GitHub webhooks and additional ACP adapters only against real usage gaps. (R03, R09, R11)

**Gate:** route tasks to two explicitly trusted hosts with correct platform affinity, recover after a worker loss, review evidence from mobile. No public SaaS or auto-deploy scope implied.

## Current decision log

| Decision | Status | Rationale |
|---|---|---|
| Keep native harnesses | M0 | Codex App Server over child stdio first. OpenCode has separate permissions and recovery semantics. |
| Build the owner service | M0 | Reuse session routing, cursor replay and bounded feedback patterns. Avoid third-party daemons, relay accounts, inherited permission defaults and IDE scope. |
| One Mac and one process | M0 | Node 26.7.0 built-ins, SQLite, authenticated HTTP commands and SSE with a durable cursor. Start with responsive HTML and JS. The original core uses no third-party runtime dependencies. |
| Independent visual verification | M1.7 | Playwright Core launches sandboxed, offline Chromium with a fresh profile. Only PNGs and bounded results reach the owner. Live hosting remains in M5.4. |
| No automatic merge/deploy, no public exposure | Baseline safety constraint | Preserve human control and limit authority. |

## Evidence and blockers

### M0.1 · Local environment

macOS 26.4.1 arm64, Git 2.54.0, Node 26.7.0 (`node:sqlite` loads), npm 11.19.0, SQLite CLI 3.51.0. Starter had no `.git`, package manifest or tests. Only throwaway repos were initialized with `git init -q --template=`. `codex login status` reported ChatGPT. `opencode auth list --pure` reported one stored credential, validity untested. No `gh` or `tailscale` on PATH. The outer sandbox blocked normal harness startup. Both probes ran with host access, with native restrictions intact.

### M0.3 · Codex CLI 0.178.0

`node spikes/codex.mjs` passed twice on live inference. The second run also checked the restored turn status. The [probe](spikes/codex.mjs) pins the CLI, runs `codex app-server --stdio` with process-local restrictions and checks the effective cwd, OpenAI provider, persistent thread, read-only sandbox, disabled tool network, `on-request` policy and `user` reviewer before each prompt.

| Observed in the second run | Sanitized evidence |
|---|---|
| Initialization and negative control | `initialize`, `initialized`, invalid `thread/read` rejected with `-32600`. |
| `thread/start` | `01a2a793-3c1b-7db2-8ab5-c17de81501ff` |
| `turn/start` and `turn/started` | `01a2a793-3f8f-70f2-9eff-6648d1ea9b7a` streamed 6 `item/agentMessage/delta` events. Requested `turn/interrupt` on the first. Received acknowledgement and `turn/completed` with `interrupted`. |
| Fresh process, `thread/resume` | Same thread ID, prior turn present with status `interrupted`. New turn `01a2a793-4d56-7a31-944d-e3f7d6605564` streamed 24 deltas and completed. |
| Permission | Replied `decline` to `item/commandExecution/requestApproval` for `touch guild-m0-denied`. Matched `serverRequest/resolved` by request ID and `item/completed` by item, thread and turn with status `declined`. Marker absent and `git status --porcelain` empty. |

No automatic grants. Unknown requests fail closed. IDs and delta counts vary. The harness keeps native history. No raw stream or credentials are stored here. This checks denial only. A successful turn after denial says nothing about whether a change was made.

### M0.4 · OpenCode 1.19.4

- **Exercised** — `node spikes/opencode.mjs` negotiated ACP v1 over stdio, created and loaded an empty session by ID, and returned `model` and `mode` config options. A separate password-protected loopback `serve` returned 401 on unauthenticated `GET /session`, then authenticated `/global/health` and `/doc` returned the installed version and 162 paths.
- **Advertised only** — ACP also lists resume, fork, list and close. The installed HTTP schema includes `/api/session/{sessionID}/` routes for history, SSE event, prompt, interrupt, model (`id`, `providerID`) and `permission/{requestID}/reply` (`once`, `always`, `reject`). Older routes include `/session/{sessionID}/abort` and `prompt_async` with `modelID`. Keep these contracts separate.
- **M2 manual check** — No provider, model change, live permission or cancellation was tested. In an empty Git repo with an authorized provider and writes set to ask, connect an ACP v1 client to `opencode acp --pure --cwd "$PWD"`. After `session/new`, select an offered model via `session/set_config_option`. Prompt for `touch guild-m0-denied`, select the offered reject option on `session/request_permission`, then run `test ! -e guild-m0-denied`. Prompt for a long count, send `session/cancel` on first text and require `stopReason: cancelled`. Restart, initialize and `session/load` the saved ID to compare history.

### M0.5 · M1 boundary and outstanding checks

1. **M1.1 first** — Register one canonical personal Git root, reject symlink escapes, allocate one disposable worktree and record its base SHA. One writer and one active turn. Start with authenticated loopback only. The Mac must stay awake and online.
2. **Adapter** — Expose capabilities, start, resume by stored ID, prompt, stream, interrupt, answer and reconcile. Store session mapping, turn IDs, sequenced redacted events and command idempotency keys in SQLite. Bind approvals to owner, workspace, thread, turn, request, exact action and expiry. Reject stale or duplicate replies. On restart compare native history and Git state. Mark uncertainty explicitly and never replay ambiguous writes.
3. **Manual M1 gate** — Put the authenticated service behind tailnet HTTPS only. On Android or iPad and Mac, verify anonymous reads, streams and commands fail, then reject a foreign-origin or missing-CSRF mutation. As owner, start a disposable task, disconnect midstream, reconnect from the last cursor and deny a marker write once. Replay the decision and verify rejection. Interrupt, resume, make a sandboxed test edit, compare displayed diff with `git diff` and verify the actual test exit code. Restart the service and check for duplicate launches.

### M1 · 2026-12-24

The owner approved M0 and selected Android or iPad for the physical-device gate. M1 uses one Mac, one registered Git root, one dedicated branch and worktree, and one native Codex thread. A new stdio child resumes that thread on follow-up. SQLite stores sequenced events, command receipts and the latest evidence. An interrupted service leaves active work unknown until an owner checks recovery. Independent actions run the fixed Node check or verify one HTML artifact.

- `node --test test/session.test.mjs` passed 8 tests covering Git isolation, permissions, stale and duplicate commands, expiry, process exit, test freshness, HTTP authorization, CSRF, logout and stream replay. Tailnet headers were simulated.
- `node spikes/m1.mjs` passed with Codex 0.178.0 on the Mac. Anonymous access failed. The fixture failed with exit 1, streamed, interrupted, resumed by native ID, declined the requested marker write, then changed 41 to 42 in the worktree only. Git showed the edit, tests exited 0 and SQLite recovered the same thread after restart.
- Chromium checks at 360, 390, 820 and 1280 CSS pixels passed. A live three-client run exercised desktop launch, tablet interruption and resume, mobile reload and denial, and shared diff and exit evidence. The browser checks used local temporary scripts. These were emulations.
- **Open M1.4** — Owner confirmed Android connectivity via Tailscale. Complete the [device flow](README.md#private-https-for-android-or-ipad), including access denial outside the owner account. Positive grants were tested only with a simulated harness. Unsupported permission types fail closed. Keep M2 on hold.
- **Exit 127** — SQLite events 8–10 were Codex shell lookup failures. The shared launcher now explicitly sets `/usr/bin:/bin:/opt/homebrew/bin` with inheritance disabled. `node spikes/path.mjs` verified a native exit 0 for seven bare commands and an absent parent-only variable. All eight regression tests passed. The restarted service loaded the policy. The Android retry completed five commands successfully, though they explicitly set PATH. The independent probe tested bare commands.
- **M1.7** — The Codex sandbox denied Playwright temp creation. A worktree temp directory still left Chromium unable to start. Navigator now owns verification. No Codex permissions changed. The [isolation review](docs/REFERENCES.md#m1-browser-verification) explains why authenticated images are the mobile preview.
- **Regression evidence** — `npm test` passed 13 tests, including browser isolation, real cross-site navigation, authenticated PNGs, revision freshness, cancellation, script failures and restart. `node spikes/path.mjs` passed against live Codex with the pinned PATH and inheritance disabled. Both HTML files from the Android demo showed a button text change at both viewport sizes without recorded errors.
- **Live feedback** — In a temporary 390px Chromium client a real Codex thread created a self-contained page, received feedback and changed the theme. Both verification runs captured both sizes. The old result became stale, the file digest changed and replacement removed the old PNGs. This was browser emulation.
- **Next, M1.8** — Restart the updated service when idle. Complete [physical visual acceptance](README.md#visual-acceptance-on-android-or-ipad) and outstanding M1.4 checks. Do not start M2.
