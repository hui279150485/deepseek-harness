---
description: "Deterministic model-free evolution: observe sessions, search bounded parameters and tool sets, evaluate with detached replay, and persist profile patches."
kind: "package-reference"
---

# @deepseek-ai/dsh-evolution

English | [中文](README.zh.md)

## Summary

This experimental package implements a deterministic, code-only evolution loop. It observes durable session events, generates bounded candidates from named seeds, evaluates them by replaying recorded episodes into detached Sessions without calling a model, and persists promoted candidates into the active profile patch. The learning loop never edits agent-loop, its own source, or arbitrary tool code.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount `@deepseek-ai/dsh-evolution` in a profile with `enabled: true`. The engine is inert by default. All deployment-varying choices are Config fields: `domains`, `autoTrigger`, `enforceToolSet`, `population`, `minEpisodes`, `improvementMargin`, `eliteSize`, `maxEpisodes`, `params` (key + min/max), `tools`, and `seedSalt`.

Every completed turn in a configured domain folds one `plugin:evolution/episode` record into the owning session. When `autoTrigger` is on and at least `minEpisodes` exist, one cycle runs: the mutator emits `population` candidates, the evaluator replays them, and the selector promotes only a challenger clearing `improvementMargin` over the incumbent. A promotion writes `plugin:evolution/candidate` and `plugin:evolution/promotion` records, updates the domain's state under a file lock, and writes bounded tool booleans into the profile's `cordis.patch.yml`. Records are appended on a later macrotask so they never reenter the `session/event` publication that produced them.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

Recorded-session coverage lives in `snapshots/session/evolution-observe/`: it replays one authored turn through the shipped headless profile with this package mounted, and its committed session log contains the `plugin:evolution/*` records one cycle writes. That scenario is `platform: posix` because the default headless composition registers `bash` on POSIX hosts and `pwsh` on Windows. `tests/engine.spec.ts` pins the exact candidate ids, winner, and promotion delta committed in that fixture, so a mutation change that silently alters recorded output fails the unit suite first.

`src/engine.ts` owns the loop and every collection; `src/index.ts` exports only what the Loader reads. Keeping the engine out of the entry means the package contributes no `ctx` service, no live event, and therefore no Cordis catalog surface.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Request context and condition

#### What the model sees

When `enforceToolSet` is on, a promoted candidate denies configured tools through `tools/pre-execute`; the model sees the deny reason `disabled by evolution` for those calls. No other model-visible text is added.

#### Token effect

Conditional: only the deny reason for calls to disabled tools reaches the model.

#### KV Cache effect

Enabling a tool-set policy changes the effective tool view, which can invalidate prefix reuse from the first changed schema token; cycles with no tool change are prefix-neutral.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Evaluation replays recorded episodes; it does not call a model, so it optimizes observed tool outcomes rather than novel behavior.
- Parameter genes contribute a small bounded fitness bias; they do not yet configure concrete runtime tunables.
- The profile patch writer updates only bounded tool booleans and identifying metadata; it never writes arbitrary code.
- Definitions live in process memory until persisted state is reloaded from disk on the next cycle.
- The evaluator scores observed episode outcomes; it does not run arbitrary user code and does not call a model. It is a search over a fixed gene space, not open-ended program synthesis.
- A plugin record is appended from `agent/turn-stopping`, which runs serially before `turn/end`; appending from the `session/event` publication itself is refused by the Session reentrancy guard.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
