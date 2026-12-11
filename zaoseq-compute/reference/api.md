# ZaoSeq Compute API v1

Base URL `https://console.zaoseq.com/api/v1`. Send `Authorization: Bearer $ZAOSEQ_API_KEY`. Bodies are JSON. Amounts are New Taiwan dollar cents, tax included; times are Unix milliseconds. Errors return `{ "error": "message" }` with the HTTP status. The full OpenAPI 3.1 document is at `https://console.zaoseq.com/api/v1/openapi.json` (no key needed).

Limits per account: 120 reads and 30 writes a minute.

## Account

| Request | Result |
| --- | --- |
| `GET /balance` | `{ balanceCents, currency }` |
| `GET /usage` | `{ balanceCents, burnCentsPerHour, balanceRunwayMinutes, instances: InstanceSpend[], at }` |
| `GET /ssh-keys` | `{ sshKeys: [{ id, name, createdAt }] }` |
| `POST /ssh-keys` `{ name, key }` | `201 { id, name }`. `key` is one OpenSSH public key line (ssh-ed25519, ssh-rsa 2048+, ecdsa-sha2-nistp256). Up to 20 keys. |

## Offers and launch

| Request | Result |
| --- | --- |
| `GET /offers` | `{ offers: [{ id, gpuModel, gpuCount, vramGb, region, rateCentsPerHour, availableGpus, environmentIds, source, ... }] }` (`source`: `datacenter` or `distributed`) |
| `POST /instances` | `201` started or `202` queued: `{ id, status, rateCentsPerHour, queued, position? }` |

Launch body: `offerId`, `name` (3–40 chars, lowercase letters, digits, `-`), `acceptImmediateService: true`, optional `sshKeyIds` (up to 5), `environmentId` (default `ubuntu`), `teamId`, `requestKey` (a UUID; resending the same value never launches twice), `volumeId` (restore a cloud volume into `/workspace` after boot; Ubuntu only). At most 5 active instances per account. Launching needs at least one hour of balance.

## Instances

| Request | Result |
| --- | --- |
| `GET /instances` | `{ instances: Instance[] }`, latest 100 |
| `GET /instances/{id}` | `Instance`: `id, name, status, gpuModel, gpuCount, rateCentsPerHour, billing, createdAt, endedAt, expiresAt, ...` |
| `GET /instances/{id}/usage` | `InstanceSpend` |
| `GET /instances/{id}/connection` | `{ host, port, username, password, command, passwordState?, tunnels: [{ name, port, localUrl, command }] }`; `409` until ready |
| `POST /instances/{id}/limits` `{ idleMinutes, idleDelete, spendLimitTwd }` | `{ id, idleMinutes, idleDelete, spendLimitCents }`. Pay-as-you-go only. `idleMinutes` 15–1440 or null; `idleDelete` needs `idleMinutes`; `spendLimitTwd` whole dollars or null, above the amount already spent. |
| `GET /instances/{id}/ssh-keys` | `{ sshKeys: [{ name, fingerprint }] }` |
| `POST /instances/{id}/ssh-keys` `{ sshKeyId }` | `202 { id, name, syncSeconds }`; Ubuntu machines with the agent only |
| `GET /instances/{id}/jobs` | `{ jobs: [{ id, installer, name, status, stage, progress, code, createdAt, finishedAt }] }`, latest 5; `installer` is `deploy-restore` or `deploy-save` for volume jobs and `deploy-render` for Blender rendering; `status` is `queued`, `running`, `done` or `failed` |
| `POST /instances/{id}/stop` | `{ id, status }`; only where stopping is offered. `status: "saving"` when a cloud volume is saved first; add `?skipSave=true` to skip |
| `POST /instances/{id}/start` | `{ id, status }` |
| `DELETE /instances/{id}` | `{ id, status: "terminated" }`; billing stops, files are erased. `status: "saving"` when a cloud volume is saved first; add `?skipSave=true` to skip |

`status` is `pending`, `running`, `stopped`, `terminated` or `error`.

`InstanceSpend`: `id, name, status, billing, funding ("balance" | "team"), rateCentsPerHour, spentCents, spendLimitCents, limitRemainingCents, idleMinutes, idleDelete, lastActiveAt, expiresAt, estimatedEndAt`. `estimatedEndAt` is when the balance, the cap or a prepaid plan stops the machine at the current price, or null.

## Cloud volumes

| Request | Result |
| --- | --- |
| `GET /volumes` | `{ enabled, priceCentsPerGbMonth, maxVolumes, maxTotalGb, volumes: Volume[] }` |
| `POST /volumes` `{ name, sizeGb }` | `201 Volume`; charged by the hour for `sizeGb` until deleted |
| `GET /volumes/{id}` | `Volume` |
| `POST /volumes/{id}/resize` `{ sizeGb }` | `Volume`; not below the used space |
| `DELETE /volumes/{id}` | `{ id }`; data is erased, including the stored objects; `409` while a machine that has not been deleted holds it |
| `POST /instances/{id}/render` `{ source, url \| scene, frameStart, frameEnd, format?, samples?, resolutionPercent?, maxSeconds? }` | `202 { id, instanceId }`; Blender Cycles on the GPU, no extra fee. `source` is `url` (`https`, ≤ 2 GB) or `machine` (a `.blend` in `~/work/render`); `format` is `PNG` (default), `JPEG` or `OPEN_EXR`; at most 5000 frames; `maxSeconds` 600–14400 (default 14400). Frames land in `~/work/render/<job id>`; progress in `GET /instances/{id}/jobs` (`deploy-render`; stages `install`, `download`, `run`, `upload`, `ready`). Running Ubuntu machine with the agent online and no other job; `503` while rendering is not enabled |
| `GET /instances/{id}/jobs/{jobId}/result` | `{ url, sizeBytes, expiresAt, urlExpiresAt }`; one-hour download link for the zip of a finished render job. Results up to 2 GB are kept 7 days; `404` when there is no result or it has expired; `409` while the job is not finished; `503` when result storage is not configured |
| `POST /instances/{id}/volume` `{ volumeId, action }` | `202 { id, instanceId }`; `action` is `restore` (volume → `/workspace`) or `save` (`/workspace` → volume; only what changed is sent and an interrupted save resumes). A machine that holds a volume also saves it every 15 minutes. Running Ubuntu machine with the agent online and no other job |

`Volume`: `id, name, sizeGb, usedBytes, objects, attachedInstanceId, hourlyCents, monthlyCents, unpaidSince, createdAt`. Sizes are 10^9 bytes per GB. `GET /volumes` also returns `priceCentsPerGbMonth`. `unpaidSince` is set when the balance reached zero: billing pauses and the volume is kept 7 days from then, then deleted. At most 50,000 regular files per volume.

## Managed rendering

No machine to run: ZaoSeq launches a GPU machine, renders, uploads the frames and deletes the machine. Charged by the second at the published hourly rate from launch to deletion, never above the quote. The quote uses the first GPU in stock from RTX 4090, RTX 5090, L40S, RTX 6000 Ada; if it is gone at launch, another listed GPU is used at its own rate with a shorter `maxSeconds`, never above the quote. Blender 5.2 LTS opens scenes saved with 5.2 or earlier; sample scene: `https://compute.zaoseq.com/samples/render-test.blend` (24 frames).

| Request | Result |
| --- | --- |
| `POST /render-quotes` `{ url, frameStart, frameEnd, format?, samples?, resolutionPercent?, maxSeconds? }` | `{ gpuModel, rateCentsPerHour, maxSeconds, maxCents, available }`; `maxCents` = hourly rate × (`maxSeconds` + 25 minutes for start-up and upload). Nothing is charged |
| `POST /render-jobs` same fields + `requestKey?` | `202 RenderJob`; `402` when the balance plus any monthly credit limit, less the remaining quotes of other open jobs, is below `maxCents`. Without stock it waits up to 30 minutes, then ends as `no_capacity`. 2 jobs render at a time per account, 20 open at most |
| `GET /render-jobs` | `{ renderJobs: [RenderJob] }`, latest 50 |
| `GET /render-jobs/{id}` | `RenderJob` |
| `DELETE /render-jobs/{id}` | `RenderJob`; free while `queued`; a `running` job stops after its machine is deleted and the time used is charged; `409` while `launching` |
| `GET /render-jobs/{id}/result` | `{ url, sizeBytes, expiresAt, urlExpiresAt }`; one-hour link to the zip (`frame_0001...`, `render.log`), kept 7 days; `409` while not `done` |

`RenderJob`: `id, status (queued | launching | running | done | failed | cancelled), stage (queued, install, download, run, upload), progress, code, reason, gpuModel, frameStart, frameEnd, format, maxSeconds, rateCentsPerHour, maxCents, chargedCents, refundedCents, costCents, resultReady, resultExpiresAt, createdAt, launchedAt, finishedAt`. Refunded in full: `install_failed`, `install_apt`, `install_download`, `install_checksum`, `render_no_gpu`, `disk_full`, `upload_failed`, `interrupted`, `no_capacity`, `bad_spec`. Time used is charged: `download_failed`, `scene_missing`, `render_failed`, `render_timeout`, `render_too_large`, `balance_exhausted`, `cancelled`.

## Launch queue

| Request | Result |
| --- | --- |
| `GET /queue` | `{ queue: [{ id, name, status, position, instanceId, reason, ... }] }` |
| `DELETE /queue/{id}` | `{ id, status: "cancelled" }` |

## AI models

No machine needed; each call is charged from the balance only when it succeeds. Errors use `{ error: { message, type, code } }`: `402` balance too low, `413` file too large, `429` busy or over a limit (per key at most 16 chat and 4 image or speech requests in progress), `503` not open or no node available. Nothing is charged for an error.

| Request | Response |
|---|---|
| `GET /models` | `{ object: "list", data: [{ id, type, pricing }] }`; `type` is `text`, `audio`, `image` or `video` |
| `POST /chat/completions` `{ model: "deepseek-v4-flash" \| "qwen3.8-27b-fp8", messages, max_tokens?, max_completion_tokens?, stream?, stream_options?, temperature?, top_p?, presence_penalty?, frequency_penalty?, seed?, stop?, n?, response_format?, tools?, tool_choice?, parallel_tool_calls?, logprobs?, top_logprobs? }` | OpenAI chat completion (`deepseek-v4-flash` is DeepSeek-V4-Flash-0731, `qwen3.8-27b-fp8` is Qwen3.8-27B-FP8); charged per input and output token, cached input at the normal input price; `max_tokens` default 2048, above 8192 counts as 8192; use `stream` for long replies (without it a reply over about 100 seconds is cut off); roles `system`, `developer`, `user`, `assistant`, `tool`; text content only (images, audio and files answer 400); other fields are ignored; these models run at a partner provider, possibly in the United States, so do not send regulated data |
| `POST /responses` `{ model, input, instructions?, tools?, tool_choice?, parallel_tool_calls?, max_output_tokens?, temperature?, top_p?, text?, stream? }` | OpenAI Responses API format for Codex (CLI, desktop app, IDE extension: `wire_api = "responses"`, `base_url = "https://console.zaoseq.com/api/v1"`, use `qwen3.8-27b-fp8`: `deepseek-v4-flash` does not call Codex's tools reliably); same models, prices and limits as chat; `input` items `message`, `function_call`, `function_call_output`, `custom_tool_call`, `custom_tool_call_output` (`reasoning` skipped); only `function` and `custom` tools reach the model; nothing stored, `previous_response_id` answers 400; streams Responses events ending in `response.completed` with `usage`; body limit 4 MB |
| `POST /messages` `{ model, messages, system?, max_tokens?, tools?, tool_choice?, stop_sequences?, temperature?, top_p?, stream? }` | Anthropic Messages API format for Claude Code (`ANTHROPIC_BASE_URL=https://console.zaoseq.com/api`, no `/v1`; key in `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY`, sent as `Authorization: Bearer` or `x-api-key`); same models, prices and limits as chat; `text`, `tool_use`, `tool_result` blocks (`thinking` skipped, images in `tool_result` replaced with a note, other images 400); only tools with `input_schema` reach the model; no prompt caching or `count_tokens`; replies have `thinking`, `text`, `tool_use` blocks; streams `message_start` … `message_delta` (`stop_reason`, `usage`) … `message_stop`; errors `{ type: "error", error: { type, message } }`; body limit 4 MB |
| `POST /images/generations` `{ model: "flux-2-klein-4b", prompt, size?, seed?, image? }` | `{ id, created, data: [{ b64_json }] }` (PNG; sizes `512x512`, `768x768`, `1024x1024`, same price) |
| `POST /audio/transcriptions` multipart `model=qwen3-asr`, `file`, `language?` | `{ text, duration }`; `duration` is the billed seconds |
| `GET /dashboard/billing/usage` | this month's inference total |

Reference images: `image` on images (1–4) and `image_url` (first frame), `last_frame` (needs `image_url`) and `reference_images` (1–3, not with `last_frame`, 768p or below) on videos. Each is PNG, JPEG or WebP up to 8 MB as an https URL or data URI; first and last frames must match the output's aspect ratio within 10%. Same price with or without images.

Speech to text: wav, mp3, m4a, flac, ogg, webm or mp4, up to 25 MB and 20 minutes; `language` such as `zh`, `en`, `ja`, detected when omitted. Chinese is returned in Traditional characters (Taiwan). Audio, transcripts, prompts and images are not stored.

## AI video (MiniMax H3)

Inference endpoints answer errors as `{ error: { message, code } }`. The price is reserved on submit and refunded on failure, cancel or a queue wait over one hour.

| Request | Response |
|---|---|
| `POST /videos/quote` `{ model, seconds?, resolution?, quality?, aspect_ratio? }` | `{ cost_cents, currency, width, height, estimated_wait_seconds }` |
| `POST /videos/generations` `{ model, prompt, seconds?, resolution?, quality?, aspect_ratio?, seed?, image_url?, last_frame?, reference_images? }` | `202 { id, status, queue_position, estimated_wait_seconds, cost_cents }` |
| `GET /videos/{id}` | `{ id, status, progress, queue_position, estimated_wait_seconds, cancellable, expires_at, content_url }`; `status` is `queued`, `running`, `completed`, `failed`, `cancelled` or `expired` |
| `GET /videos/{id}/content` | MP4 |
| `POST /videos/{id}/cancel` | the cancelled job (queued jobs only) |

A full queue answers `429` at once and charges nothing.

Formats (`16:9` or `9:16`): `352p` (640×352), `480p` (832×480), `720p` (1280×704) `light` 5–15 seconds; `768p` `light`/`medium` 5–15 seconds, `high`/`max` 5–10 seconds; `1080p` (1920×1088) and `1440p` (2560×1440) `light` 5–10 seconds.

## Status codes

`400` bad request · `401` invalid key · `402` balance below one hour · `403` email not verified, account under review, restricted region, or a team launch outside the GPU models or GPU count the team owner allows · `404` not found · `409` wrong state · `415` body must be JSON · `423` volume held by another machine · `429` rate limit · `503` configuration cannot launch now
