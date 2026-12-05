# Security policy

ClawOps is a private, pre-1.0 MVP deployed as a shared cloud control plane with
local sidecars. This document describes the security model, how to report
problems, and which risks are accepted for the current release.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.2.x | Yes, current MVP release |
| < 0.2 | No |

## Reporting a vulnerability

The repository is private. Report suspected vulnerabilities directly to the
repository maintainers; do not open a public issue, post details in chat, or
attach real credentials. Include the affected version, a reproduction, impact,
and any suggested fix. Maintainers acknowledge reports within two working days
and coordinate a fix and disclosure with the reporter.

## Security model

- **Shared cloud, isolated accounts.** One `cloud-server` and console serve many
  accounts. Instances, tasks, events, audits, cases, and statistics are scoped by
  account ownership; machine endpoints require a per-instance Bearer token whose
  SHA-256 hash is stored server-side.
- **Local sidecar.** The sidecar listens only on `127.0.0.1:18791`. It accepts
  hooks from the local plugin, polls commands outbound, and never opens an
  inbound port to the internet.
- **Confirmation gate.** Detection and diagnosis are automatic. Only a
  user-confirmed card can trigger the four allowlisted repair runbooks; results
  are verified independently before being written as cases.
- **Data boundary.** Model keys, raw chats, full configuration, and snapshots
  stay on the user's machine. Egress fields are allowlisted and redacted
  (API keys, Bearer tokens, JWTs, URL credentials, secrets in JSON, local paths).
- **Shared case statistics.** Fault fingerprints, recommended actions, outcomes,
  and success rates are shared across accounts to improve diagnosis for everyone.
  Case payloads sent to instances exclude instance and task identifiers, and case
  detail listings remain per-account.
- **Sessions.** The console uses an HttpOnly, SameSite=Lax session cookie with a
  30-day TTL; `Secure` is set when `CLAWOPS_SECURE_COOKIES=1` or the request
  reports `X-Forwarded-Proto: https`. Passwords use scrypt with per-user salts.

## Known limitations (accepted for 0.2.x)

- **No built-in TLS.** Terminate TLS at a reverse proxy and set
  `CLAWOPS_PUBLIC_URL` to the HTTPS origin before exposing the service.
- **No SSO, MFA, or role separation.** All accounts are equal owners of their own
  instances.
- **Rate limiting is limited to authentication endpoints.** Signup and login are
  throttled in memory per process; there is no general API quota or
  cross-replica limit yet.
- **Signup is open by default.** Set `CLAWOPS_SIGNUP_DISABLED=1` for private
  deployments.
- **Proxy headers are trusted.** `X-Forwarded-For` and `X-Forwarded-Proto` are
  used as-is; only deploy behind a proxy that overwrites them.
- **SQLite single node.** No horizontal scaling or external database support.
- **No retention policy.** Events, audits, and cases accumulate; prune the data
  directory deliberately.
- **Installer executes remote code.** `install.ps1 | iex` is intentional; only
  run it from a trusted HTTPS deployment.
- **Test images contain a private model key.** Keep `openclaw-test` private and
  rotate the key after the event.

## Deployment checklist

1. Serve the console and API over HTTPS through a reverse proxy.
2. Set `CLAWOPS_PUBLIC_URL=https://…` and `CLAWOPS_SECURE_COOKIES=1`.
3. Set `CLAWOPS_SIGNUP_DISABLED=1` unless public signup is intended.
4. Do not expose port 4100 directly; keep only the proxy reachable.
5. Back up and prune the SQLite data volume; rotate instance tokens after any
   suspected leak.
6. Keep `openclaw-test` and all credential-bearing artifacts private.
