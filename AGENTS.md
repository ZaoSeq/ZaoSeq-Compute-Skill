# ZaoSeq Compute (GPU rental)

Rent pay-as-you-go GPU machines on https://compute.zaoseq.com with `node zaoseq.mjs <command>` (Node.js 18+). The API key is in `ZAOSEQ_API_KEY`; never print it, ask for it in chat, or write it to a file. Add `--json` when parsing output. Full API: https://compute.zaoseq.com/api/v1/openapi.json.

Billing runs by the second from launch until delete; shutting down inside the machine does not stop it.

1. Show the user the hourly price (`offers`) and the cap you will set; launch only after they agree.
2. Launch with a cap and idle auto-delete: `launch <offer-id> <name> --yes --key <key-id> --limit <TWD> --idle 30 --idle-delete`, then `wait <id>`.
3. `connect <id>` prints the SSH command, the password if any, and SSH tunnel commands for ComfyUI, JupyterLab and vLLM. Web UIs listen only on the machine's 127.0.0.1; use the tunnels, never expose ports.
4. Work in `~/work` (also `/workspace`). Download models on the machine; run long jobs under `tmux` or `nohup`.
5. Check `usage --json` at least every 30 minutes and report `spentCents` and `estimatedEndAt`. Change the cap with `limit <id> <TWD>`.
6. Copy results back with `scp`, then `rm <id> --yes`. Deleting erases all files.

SSH keys: `keys`, `key-new <name> <file.pub>`, `key-add <id> <key-id>` (running Ubuntu machines, effective in about 60 seconds).

Errors: `402` top up needed, do not retry · `409` wrong state, read the message · `202 queued` no stock, waits in the launch queue · `429` slow down · `401` bad key.
