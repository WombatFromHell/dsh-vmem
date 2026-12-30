# dsh-vmem

DeepSeek Harness bundle for **pi-vmem** virtual-memory compaction, with lossless
session recall and compatibility aliases from the earlier pi-vcc port.

## Behavior

- The `dsh-vmem` service extends `BasicCompactionEngine`, retaining its pressure
  thresholds, region selection, shrink gate, retry handling, and summary events.
  In the default `vmem` compaction mode, `summarize()` builds a deterministic
  VMEM summary from DSH messages and does not call an LLM. Repeated compactions
  merge prior sections with deduplication instead of nesting the previous summary.
- Cold, foldable tool results are replaced on the DSH surface by
  `[Paged out #obs_N]` handles. Original payloads remain in the session event log
  and in a compact content-addressed ref store under `.dsh/vmem` (or
  `VMEM_STORAGE_ROOT`). Folded payloads are stored as chunked-zstd blobs
  (`blobs/<sha256>.zst`) anchored by `obs_NNN -> sha256` rows in
  `refs/manifest.jsonl`; identical payloads share one blob. `read_ref` decompresses
  only the chunks covering the requested range, pages and pins archived payloads,
  and checkpoints, manifests, and blobs use atomic, no-follow writes and reject
  symlink traversal.
- `vmem_recall` searches live and shadowed history, including full-content
  expansion with line ranges and byte caps. `/vmem` reports folding/cache-debt
  state, `/vmem-fold` forces a fold batch, and `/vmem-recall` exposes recall as a
  command.
- Setting `vmem.compaction.mode` to `delegate`, or `vmem.compaction.enabled` to
  `false`, delegates summary/overflow interception to the basic backend. VMEM
  folding remains active. If folding cannot append a surface replacement,
  overflow is delegated rather than retried unchanged.

The legacy `vcc_recall` tool, `/vcc`, and `/vcc-recall` remain available for
compatibility. `/vcc` is a preview of the legacy VCC compiler; it is not the
default VMEM summarizer.

Example tool calls:

```js
read_ref({ refId: "obs_001", startLine: 1, endLine: 40 });
vmem_recall({ query: "timeout", expand: [42], scope: "all", maxBytes: 20000 });
```

## Configuration

Configure the `vmem` object on the `dsh-vmem` preset row or on the host-level
`dsh-vmem-tuning` row. `VMEM_*` environment variables are also supported by the
core config, including `VMEM_COMPACTION=delegate` and
`VMEM_INTERCEPT_COMPACT=false`.

```yaml
- id: dsh-vmem-tuning
  config:
    thresholdRatio: 0.9
    retainTokens: 16000
    headroomTokens: 1000
    vmem:
      compaction:
        mode: vmem
```

Route headroom is derived from the live adapter window and output reservation;
the values above are fallback/default tuning, not a fixed per-route buffer.

## Install and verify

```text
dsh plugin --profile web add github:WombatFromHell/dsh-vmem#<sha>
# Or install a local bundle:
dsh plugin --profile web add file:/absolute/path/to/dsh-vmem
```

Pin a commit; an unpinned git spec is not updatable. The bundle ships plain ESM
and declares no build scripts. Replacing an installed module generation requires
a profile restart.

Run `npm test` for the unit and adapter/integration suite. Run `npm run test:e2e`
for the real CLI integration test; it requires `dsh` on `PATH` and the pinned
packages in the registry/cache. The test uses a throwaway `DSH_HOME` and workspace,
a keyless mock adapter, and asserts a real fold, checkpoint/ref persistence,
`vmem_recall`, and `read_ref`. It does not exercise interactive slash-command
dispatch or a credentialed live model; command handlers have focused tests.

The requested `dsh-vcc` guide path is unavailable. See [DESIGN.md](./DESIGN.md)
for the architecture, Mermaid diagrams, invariants, and explicit limitations.

## Layout

- `index.js`: compaction service and lifecycle registration.
- `lib/vmem-runtime.js`: DSH folding, checkpoints, recovery, hooks, and metrics.
- `lib/vmem-compaction.js`: DSH-to-VMEM deterministic summary adapter.
- `lib/vmem-tools.js`, `lib/vmem-commands.js`: VMEM recall and status interfaces.
- `lib/dsh-adapter.js`, `lib/session-source.js`, `lib/recall-core.js`: DSH
  message/event conversion and shared recall algorithms.
- `src/vmem-core/`: Pi-agnostic pi-vmem core (MIT).
- `src/core/`: legacy pi-vcc compiler used only by the compatibility preview.
- `cordis.patch.yml`: preset rows, tuning entry, and compatibility wiring.
- `DESIGN.md`: architecture, Mermaid graphs, lifecycle, invariants, and limitations.

## Attribution

The VMEM core is ported from **pi-vmem** (MIT). The compatibility compiler and
recall code are adapted from **pi-vcc** (MIT), derived from **pi-blackhole** and
**invisible-continue** (MIT). See `NOTICE` for the complete notices and license
texts.
