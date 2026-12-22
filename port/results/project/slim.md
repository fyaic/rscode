# RSCode Slim

What was measured to make RSCode Slim ([docs/packaging.md](../../docs/packaging.md), "RSCode Slim"), on 2026-12-16. The choices that follow from it are in `port/notes.md`, "RSCode Slim". RSCode 1.151.0.1 and Slim made from it, against VS Code 1.143.1, with Claude Code 2.1.348, on an Apple M4 Max with macOS 26.6.2, in daily use during the runs: 1-minute load 3 to 15.

## Result

| | VS Code | RSCode | Slim |
|---|---|---|---|
| On disk | 886 MB | 354 MB | 211 MB |
| Window, no chat | 0.34 s | 0.37 s | 0.38 s |
| Ready (CPU settled), no chat | 6.88 s | 1.48 s | 0.95 s |
| CPU time until ready, no chat | 5.53 s | 0.68 s | 0.50 s |
| Idle CPU 30 to 40 s after launch, no chat | 16.8 % of a core | 0.7 % | 0.2 % |
| Settled footprint, no chat | 601 MiB | 162 MiB | 154 MiB |
| Claude Code asks for its process | 1.58 s | 1.00 s | 0.98 s |
| Footprint with one chat, window in front | 1153 to 1175 MB | 650 MB | 650 MB |
| Footprint with one chat, window behind | 1153 to 1175 MB | 430 MB | 400 MB |
| CPU while a reply streams | 47 % of a core | 46 % | 46 % |
| CPU of the Git extension's `git` while files change | up to 5 % of a core | up to 5 % | 0 |

Slim is smaller and does less at launch and at idle. A chat opens and streams as in RSCode: what is left is Claude Code's page and process, which are the same in both.

How to read it:

- The rows without a chat are from `port/tools/perf/bench` (3 runs, `IDLE_FROM=30 IDLE_SECONDS=10`, a folder of 4 files), on a Slim build that still had Git on and no package trim. VS Code is known to work in bursts at about 30 s, so its idle row is not its settled value; `port/results/project/benchmark.md` measures later.
- The rows with a chat are from the scripts that became `port/tools/perf/bench-claude`: 6 runs for the launch, 3 for the rest, in a repository of 9,982 files, with a file changing every second while the reply streams.
- The footprint of RSCode and Slim with a chat is bimodal, so the rows give the two values, not a median. WebKit's GPU process is the difference, see below.

## Where the memory of a chat is

One chat in Slim, window behind, in MB: extension host (Bun) 115 to 125, the app 95 to 110, the chat's page 95 to 105, `claude` 67, WebKit's GPU and network processes 20. A long chat's page grows: 337 MB, peak 679, in a session in daily use. Each further chat adds a page and a `claude` process: by these numbers about 160 MB, and more as its page grows.

### The 230 MB of WebKit's GPU process

With the window in front, the GPU process holds 245 MB instead of 13, in 50 regions of graphics memory that no process maps (`footprint`: "Owned physical footprint (unmapped) (graphics)"). It is WebKit's own: a `WKWebView` of 30 lines of Swift does the same.

| Page in a bare `WKWebView`, focused | GPU process |
|---|---|
| Static text | 14 MB |
| A canvas with one rectangle | 14 MB |
| A masked box and a rotating one | 28 MB |
| A text field with the caret in it | 247 MB |
| Text that grows every 20 ms | 242 MB |

It is there once per app, not per chat, and goes when nothing draws.

Turning WebKit's `AcceleratedDrawingEnabled` feature off avoids it, at a price (a page of growing text, 2 runs each):

| | GPU process | Page | CPU: GPU process, page, app |
|---|---|---|---|
| Default | 253 MB | 184 to 207 MB | 9.6, 10.3, 5.4 % of a core |
| Accelerated drawing off | 7 MB | 125 MB | 4.1, 11.5, 14.2 % |

The app's share is its main thread, which also handles keys and draws the window. Scrolling and energy were not measured. `SupportHDRDisplayEnabled`, `CanvasUsesAcceleratedDrawing` and `PreferPageRenderingUpdatesNear60FPSEnabled` off changed nothing. `UseGPUProcessForDOMRenderingEnabled` off moves the memory into the page (420 to 435 MB).

## Where the CPU of a streaming reply goes

In % of a core, Slim, 50 pieces of 12 characters a second: the page 25, the extension host 7, `claude` 5, the app 4, WebKit's GPU process 3, its network process 1.

## What the launch to a chat is made of

From Claude Code's and the host's logs, in a warm start: 0.45 s from the start of the extension host to the page asking for its `claude` process. Loading Claude Code's extension takes 0.15 s of it and the page's first message comes 0.17 s after the web view is made. Claude Code keeps compiled code between starts only where the app's name begins with "Visual Studio Code" (`start.js` in the extension), so RSCode compiles it each time.

## Tried and not kept

| Change | Effect | Why not |
|---|---|---|
| Fewer built-in extensions, for memory | 15 MB of about 420 with a chat | Kept for the disk and the launch; it is no answer to memory |
| `bun --smol`, or a 512 MB limit, for the extension host | none: about 110 MB each way | |
| Leave features out of the binary | debug 1.06 MB, notebooks 0.81, testing 0.76, comments 0.48, tasks 0.40, welcome 0.32, of 71 MB | They are woven through the workbench: each update would conflict |
| `opt-level = "s"` but for the hot crates, `panic = "abort"` | 198 MB on disk instead of 211 | Speed matters more than size |
| `opt-level = "s"` everywhere, `panic = "abort"` | 190 MB | As above, and drawing code may be slower |
| `target-cpu=native`, `panic = "abort"`, at `opt-level = 3` | 199 MB; no gain in launch, streaming CPU or memory | Slim uses the normal release profile |
| Metal shaders compiled in the build | not built; `runtime_shaders` shows no slower window (0.38 s against 0.37 s) | It needs a component of Xcode to download |
| Activate Slim's extension on `*` instead of `onStartupFinished` | the chat 0.04 s sooner, in each of 6 runs | It may run before the tabs are restored, and then open a second chat |
| Unload the chats that are not shown | about 160 MB for each | Chats work in the background; Claude Code asks for its page to be kept |
| Accelerated drawing off | 300 MB | More CPU on the main thread, through a private switch of WebKit |

## Git off

The Git extension against none (`git.enabled`), in the repository of 9,982 files, 3 runs: 46 `git` calls and 0.84 s of CPU fewer at launch, the chat 0.06 s sooner, and 4 to 5 % of a core less while a file changes every second. It refreshes only while the window is in front, so runs behind another window show 0. Claude Code's extension does not use the Git extension's API; `claude` runs `git` itself.

## Run it again

```sh
APPS="slim=$HOME/Applications/RSCode Slim.app/Contents/MacOS/rscode;rscode=/Applications/RSCode.app/Contents/MacOS/rscode;vscode=/Applications/Visual Studio Code.app/Contents/MacOS/Code" port/tools/perf/bench-claude
```

`FOLDER=<clone> CHURN=1` is the test with changing files, and `GIT=0` turns the Git extension off. Compare memory only between runs with the same `front`. A later run of the tool, one round each, gave 1.07 s and 673 MB in front (Slim), 1.66 s and 423 MB behind (RSCode), 2.24 s and 1091 MB behind (VS Code).
