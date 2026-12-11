---
name: zaoseq-compute
description: Rent and operate pay-as-you-go GPU machines on ZaoSeq Compute (compute.zaoseq.com) with a spending cap. Use when the user wants to run GPU work in the cloud through ZaoSeq — launch an RTX 4090 or other GPU, SSH in, install ComfyUI/vLLM/PyTorch, run jobs, open web UIs through SSH tunnels, watch cost and time left, and delete the machine when done. Also use when the user mentions ZaoSeq, a zsk_ API key, or zaoseq.mjs.
---

# ZaoSeq Compute

ZaoSeq Compute rents GPU machines by the second from a prepaid balance (New Taiwan dollars). You operate it through `scripts/zaoseq.mjs` (Node.js 18+, no dependencies), which wraps the v1 API. Every machine costs money from the moment it starts until it is deleted, so cost control comes first.

## Setup

- The user creates an API key under Console → API keys at https://compute.zaoseq.com and puts it in the environment as `ZAOSEQ_API_KEY` (starts with `zsk_`). Never ask the user to paste the key into chat, never print it, never write it to a file or commit it.
- Run the CLI from this skill: `node <skill-dir>/scripts/zaoseq.mjs <command>`. Add `--json` whenever you parse output.
- The newest CLI is also served at https://compute.zaoseq.com/cli/zaoseq.mjs.

## Rules

1. Before launching, tell the user the hourly price (`offers`) and the spending cap you will set, and get their go-ahead. Launching needs `--yes`; deleting needs `--yes`.
2. Always set a spending cap at launch (`--limit <TWD>`), and idle auto-delete (`--idle 30 --idle-delete`) unless the user says otherwise. The machine is deleted automatically when the cap is reached.
3. Check `usage --json` before long steps and at least every 30 minutes while a machine runs. Report spent amount and `estimatedEndAt` to the user.
4. When the work is done, copy results back, then delete the machine with `rm <id> --yes`. Shutting down inside the machine does not stop billing.
5. Deleting erases all files on the machine. Copy anything the user needs before `rm`.
6. Web UIs (ComfyUI, JupyterLab, vLLM) listen only on the machine's 127.0.0.1. Reach them through the SSH tunnel commands from `connect`; never try to expose a port publicly.

## Workflow

```bash
Z="node <skill-dir>/scripts/zaoseq.mjs"
$Z usage                                   # balance, hourly spend, time left
$Z offers --json                           # pick an offer id; note rateCentsPerHour
$Z keys --json                             # saved SSH keys; add one with key-new if empty
$Z key-new laptop ~/.ssh/id_ed25519.pub    # only a .pub file, never the private key
$Z launch <offer-id> my-job --yes --key <key-id> --limit 300 --idle 30 --idle-delete
$Z wait <instance-id>                      # until running (default 600 s)
$Z connect <instance-id>                   # ssh command, password if any, tunnel commands
```

Then work over SSH with the printed command. Use `-o StrictHostKeyChecking=accept-new` on the first connection so it does not stop at the yes/no prompt.

```bash
$Z usage --json                            # spentCents, limitRemainingCents, estimatedEndAt
$Z limit <instance-id> 500 --idle 30 --idle-delete   # raise or change the cap
$Z rm <instance-id> --yes                  # done: stop billing, erase files
```

## On the machine

- Ubuntu with NVIDIA drivers. The login account is `zaoseq` (or the provider's default) with passwordless sudo.
- Working folder: `~/work`, also reachable as `/workspace`. Files survive container restarts and are erased when the machine is deleted.
- An SSH key added after boot (`key-add`) works within about 60 seconds. It is written to root's and the login account's `~/.ssh/authorized_keys`.
- Datacenter bandwidth is high; download large models directly on the machine (Hugging Face, Civitai, GitHub) instead of uploading from the user's computer.
- Run long jobs under `tmux` or `nohup` so they survive SSH disconnects, and write logs to `~/work`.
- Copy results back from the user's computer: `scp -P <port> -r <user>@<host>:~/work/output ./output`.

## Errors

See [reference/api.md](reference/api.md) for every endpoint and field. Common cases:

- `402`: balance too low for one hour. Tell the user to top up; do not retry.
- `409`: wrong state (not running yet, already deleted, cap below amount already spent, no agent on a non-Ubuntu machine for `key-add`). Read the message and adjust.
- `202` with `queued: true` on launch: no stock; the request waits in the launch queue and starts automatically when stock appears. Check it with `GET /api/v1/queue`; cancel with `DELETE /api/v1/queue/{id}` (see the reference).
- `429`: rate limit (120 reads, 30 writes per minute). Wait and retry less often.
- `401`: key invalid or revoked. Ask the user to check `ZAOSEQ_API_KEY`.
