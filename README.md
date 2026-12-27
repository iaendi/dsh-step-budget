# dsh-step-budget

A per-turn **model-step budget** for DSH 0.3.x and 0.4.x (tested with
0.4.0-rc.1). It limits how many
model requests one user turn can make, warns the model before budget runs out,
then blocks tools so it must deliver a closing summary.

It implements the step-budget idea from the 2026-12-16 cost investigation:
9237's six user turns took 582 model steps because each step generally issued
one small tool call. This plugin adds a hard stop to that loop.

## Behaviour

One **step** is one model request; a step may contain several parallel tool
calls. The budget is per Agent and per turn (a new `turn` number).

With the defaults (`maxSteps: 30`, `warnRatio: 0.75`, `graceSteps: 1`):

- **Step 1** gets an opening notice stating the 30-step budget and asking the
  model to plan, batch independent work, and leave room to close out.
- **Step 23** gets a model-visible notice: only 7 budgeted steps remain; stop
  opening branches and start consolidating.
- **Step 30** is the final budgeted step. Its notice says tools are now blocked
  and asks for a concise closing answer. A tool guard enforces that block.
- If the model ignores the notice and calls a tool on step 30, the call is
  denied and one **grace** step (31) is allowed to produce the closing answer
  with tools still blocked.
- If it still calls a tool on the grace step, the next pre-step is rejected,
  ending the turn as blocked. The effective maximum is `maxSteps + graceSteps`
  model requests.
- A new user message starts a new turn at step 1 with a fresh budget.
- A plugin activated in the middle of a turn does not retroactively budget that
  turn; enforcement starts at its next turn.

Subagents are Agents too: each gets its own fresh budget. That bounds an
expensive subtree as well, but it is not a shared budget across the tree.

## Configuration

The bundle patch sets the defaults. They can be changed in the owning profile's
`cordis.patch.yml` under the `dsh-step-budget` row:

```yaml
- id: dsh-step-budget
  name: '@local/dsh-step-budget'
  config:
    enabled: true
    maxSteps: 30       # 1..1000, includes the final budgeted step
    warnRatio: 0.75    # 0 disables the warning; 0..1
    graceSteps: 1      # extra wrap-up model steps after tools are blocked; 0..20
    announceStart: true # state the budget at step 1
```

Set `enabled: false` to unload enforcement without uninstalling the bundle.
Invalid values fail the plugin load loudly.

## What it does not do

- It counts model steps, not wall time or token cost.
- It does not kill background processes or tools that were already running.
- One step can still run a large script or program; the budget limits model
  round trips, not the work done inside a tool call.
- It is a closing mechanism, not a quality guarantee: a generous task may stop
  early with an honest partial answer and ask the user to continue in a new
  turn. That is intentional.

## Install and verify

```bash
dsh plugin add github:iaendi/dsh-step-budget
```

The bundle inserts the `dsh-step-budget` Host row. No tools are added to the
model-facing tool list.

Local checks: `npm test` runs `tests/step-budget.test.mjs` with Node's test
runner. It covers config validation, the step classes and the complete
pre-step → guard flow with a stub message factory.
