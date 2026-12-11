# ZaoSeq Compute API v1

Base URL `https://compute.zaoseq.com/api/v1`. Send `Authorization: Bearer $ZAOSEQ_API_KEY`. Bodies are JSON. Amounts are New Taiwan dollar cents, tax included; times are Unix milliseconds. Errors return `{ "error": "message" }` with the HTTP status. The full OpenAPI 3.1 document is at `https://compute.zaoseq.com/api/v1/openapi.json` (no key needed).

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
| `GET /offers` | `{ offers: [{ id, gpuModel, gpuCount, vramGb, region, rateCentsPerHour, availableGpus, environmentIds, ... }] }` |
| `POST /instances` | `201` started or `202` queued: `{ id, status, rateCentsPerHour, queued, position? }` |

Launch body: `offerId`, `name` (3–40 chars, lowercase letters, digits, `-`), `acceptImmediateService: true`, optional `sshKeyIds` (up to 5), `environmentId` (default `ubuntu`), `teamId`, `requestKey` (a UUID; resending the same value never launches twice). At most 5 active instances per account. Launching needs at least one hour of balance.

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
| `POST /instances/{id}/stop` | `{ id, status }`; only where stopping is offered |
| `POST /instances/{id}/start` | `{ id, status }` |
| `DELETE /instances/{id}` | `{ id, status: "terminated" }`; billing stops, files are erased |

`status` is `pending`, `running`, `stopped`, `terminated` or `error`.

`InstanceSpend`: `id, name, status, billing, funding ("balance" | "team"), rateCentsPerHour, spentCents, spendLimitCents, limitRemainingCents, idleMinutes, idleDelete, lastActiveAt, expiresAt, estimatedEndAt`. `estimatedEndAt` is when the balance, the cap or a prepaid plan stops the machine at the current price, or null.

## Launch queue

| Request | Result |
| --- | --- |
| `GET /queue` | `{ queue: [{ id, name, status, position, instanceId, reason, ... }] }` |
| `DELETE /queue/{id}` | `{ id, status: "cancelled" }` |

## Status codes

`400` bad request · `401` invalid key · `402` balance below one hour · `403` email not verified, account under review, or restricted region · `404` not found · `409` wrong state · `415` body must be JSON · `429` rate limit · `503` configuration cannot launch now
