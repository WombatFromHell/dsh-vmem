# DESIGN — dsh-vmem

`dsh-vmem` is a DeepSeek Harness bundle for deterministic virtual-memory folding,
lossless recall, and no-LLM compaction summaries. User-facing configuration and
verification commands are in [README.md](./README.md).

## 1. Composition

The bundle mounts a `DshVmemCompactionEngine` through the preset `compaction`
group. The engine extends `BasicCompactionEngine`, so DSH retains ownership of
pressure triggers, region selection, shrink checks, retries, and durable
compaction mutation. VMEM supplies the deterministic `summarize()` implementation
and the independent folding runtime.

The host-level `dsh-vmem-tuning` row makes the defaults patch-addressable. The
same bundle registers VMEM tools and commands plus the legacy VCC compatibility
interfaces. There is one compaction owner; delegate and disabled modes leave
summary/overflow interception to the basic backend while folding remains active.

## 2. Module graph

```mermaid
flowchart LR
  IDX["index.js<br/>DSH service, hooks, tools, commands"]
  RT["lib/vmem-runtime.js<br/>folding, projection, recovery, metrics"]
  CP["lib/vmem-compaction.js<br/>deterministic summary"]
  INT["lib/vmem-tools.js + lib/vmem-commands.js<br/>read_ref, vmem_recall, /vmem surfaces"]
  LEG["lib/commands.js + src/core/<br/>legacy VCC compatibility"]
  AD["lib/dsh-adapter.js + lib/session-source.js<br/>DSH message/event conversion"]
  CORE["src/vmem-core/<br/>Pi-agnostic engine, gate, store, recall"]
  IDX --> RT
  IDX --> CP
  IDX --> INT
  IDX --> LEG
  RT --> AD
  RT --> CORE
  CP --> AD
  INT --> CORE
  AD --> CORE
```

`src/vmem-core` has no DSH imports. DSH-specific adaptation stays in `lib/` and
`index.js`; the core operates on plain messages, configuration, checkpoints, and
refs.

## 3. Request and tool lifecycle

```mermaid
sequenceDiagram
  participant DSH
  participant RT as VmemRuntime
  participant ENG as VirtualContextEngine
  participant ST as Refs + checkpoint
  DSH->>RT: session/event
  RT->>RT: calibrate tokens and reset overflow retry
  DSH->>RT: tools/post-execute
  RT->>ENG: record tool result + HSA wrap
  DSH->>RT: agent/pre-step
  RT->>ENG: projectMessages + gate/fold
  ENG->>ST: write refs + checkpoint
  RT->>DSH: registered surface replacements
  DSH->>RT: agent/request
  RT->>ST: metrics.jsonl
  DSH->>RT: agent/request-error
  alt overflow and retry available
    RT->>ENG: emergency fold
    RT->>DSH: retry after surface append
  else otherwise
    RT->>DSH: delegate
  end
  DSH->>RT: compaction summarize()
  RT->>RT: deterministic summary without LLM
```

The original DSH event log is never rewritten; folding uses registered surface replacements.

## 4. Fold decision and recovery

```mermaid
flowchart TD
  A["cold tool result"] --> B{"error, read_ref, pinned,<br/>non-text, or hot window?"}
  B -- yes --> Z["pass through"]
  B -- no --> C{"API break-even<br/>or local high-water?"}
  C -- no --> Z
  C -- yes --> D{"cooldown, debt,<br/>or stable generation?"}
  D -- yes --> Z
  D -- no --> E["write ref + handle + checkpoint"]
  F["forced / emergency fold"] -.-> E
```

Forced paths are explicit; an overflow retry still requires a successful surface append. `read_ref` pages and pins archived text, and recovery reconciles the checkpoint with DSH replacement events.

## 5. Durable state

```mermaid
flowchart LR
  DSH["DSH session JSONL<br/>raw history + recall"] --> ENG["VirtualContextEngine"]
  ENG --> |jsonl anchor append| MAN["refs/manifest.jsonl<br/>refId -> sha256"]
  ENG --> |chunked zstd, atomic write-once| BLOB["blobs/<sha256>.zst"]
  ENG --> |atomic checkpoint| CKPT["checkpoint.json"]
  RT["VmemRuntime"] --> |request metrics| MET["metrics.jsonl"]
  CKPT --> |restore + reconcile| ENG
  MAN --> |read_ref resolves anchor| ENG
  BLOB --> |read_ref decompresses range, pins| ENG
```

Observation payloads are immutable content-addressed blobs. Identical content within a
session shares one `<sha256>.zst` file; each `obs_NNN` anchor is a JSONL row in
`refs/manifest.jsonl` (last valid row per ref wins, preserving overwrite semantics).
The blob is a versioned binary container whose index splits text into 64 KiB
line-aligned chunks, each independently zstd-compressed (or stored raw when
compression expands it). `read_ref` verifies the header against its manifest anchor,
seeks only overlapping chunks through the filename offset table, and reconstructs the
requested line range. Ref lookup is manifest-only; obsolete `.txt` refs are not read.

`VMEM_STORAGE_ROOT` can relocate the store. DSH's append-only session JSONL remains
the source of truth for raw history and recall. Manifest, blob, and checkpoint writes
use atomic/no-follow operations and reject unsafe targets.

## 6. Supported surfaces

| Surface                             | Behavior                                                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `read_ref`                          | Read a ref or manifest, page by line range, and pin the artifact.                                                            |
| `vmem_recall`                       | Search active lineage or full log, with query, expansion, pagination, scope, touched mode, line ranges, and byte caps.       |
| `/vmem`                             | Report folding, pinning, and cache-debt status.                                                                              |
| `/vmem-fold`                        | Force one cold-tool-result fold batch.                                                                                       |
| `/vmem-recall`                      | Expose recall as a human command.                                                                                            |
| `/vcc`, `/vcc-recall`, `vcc_recall` | Legacy compatibility aliases; `/vcc` is a preview, not the default summarizer.                                               |
| Compaction `summarize()`            | Deterministic summary with task, files, deduplicated ranked anchors, merged prior sections, recall links, and current state. |

## 7. Configuration

Configure the `vmem` object on the `dsh-vmem` row or the host-level
`dsh-vmem-tuning` row. `VMEM_*` environment variables override file/row values,
including `VMEM_MODE`, `VMEM_LOCAL_HIGH_WATER`, `VMEM_MIN_REQUESTS_BETWEEN`,
`VMEM_COMPACTION`, `VMEM_INTERCEPT_COMPACT`, and `VMEM_STORAGE_ROOT`.
`pi-vmem-config.json` parsing remains in the Pi-agnostic core, but DSH runtime
configuration is row config plus environment variables.

## 8. Verification and limits

- `node --test` runs the unit and adapter/integration suite, including engine,
  store, recall, hooks, runtime, compaction, retention, and command handlers.
- `npm run test:e2e` runs `test/vmem-e2e.test.js` with a throwaway `DSH_HOME`, a
  real headless + SDK-preset profile, and a keyless mock adapter. It asserts a
  real CLI turn, a large tool result, an actual fold, checkpoint/ref persistence,
  `vmem_recall`, and `read_ref`.
- The E2E test does not exercise interactive slash-command dispatch or a
  credentialed live model. Command handlers are covered by focused tests; a live
  model run remains a separate verification requirement.
- Pi journal entries, Pi-specific UI/toast APIs, and provider-native cache
  guarantees are not ported. The requested `dsh-vcc` guide path is unavailable;
  this document and README are the support documentation for this bundle.
