# wl-website

White-label community website: Next.js (App Router), Prisma + Postgres, Auth.js. One Docker
Compose deployment per client site. `README.md` covers features and first-time setup; this
file records what is not written down elsewhere.

## Checks

There is no CI. Nothing runs on push or on a pull request, so run these locally before merging:

```sh
npx tsc --noEmit
npm run lint
npm run build
```

There is no automated test suite. Changes to auth, uploads or access rules need a manual
runtime test against a real Postgres.

## Deploying

Production runs on the Hetzner VPS `snare` (`ssh snare`, user `alanwhite`, never root).

| Site | Directory on snare | State |
| --- | --- | --- |
| gartloch.org | `~/gartloch-org` | Live client site. Deploy here. |
| arwhite.xyz | `~/pipeband` | Old test/demo instance, deliberately left on an older commit. Do not update it unless asked. |

`~/wl-gateway` is the shared nginx gateway in front of both.

snare is IPv6-only, with no native IPv4 route to github.com. Each site directory is a clone
whose `origin` is `https://github.com/alanwhite/wl-website.git`, and git reaches GitHub through
the Cloudflare WARP SOCKS proxy (`http.proxy=socks5h://127.0.0.1:40000` in snare's global git
config). This has been unreliable in the past. Before deploying, confirm it works:

```sh
ssh snare "cd ~/gartloch-org && git fetch origin && git status -sb"
```

If the fetch fails, stop and tell Alan rather than improvising another route. Never run
`warp-cli mode warp` on snare: it takes over all routing and kills SSH. WARP stays in `proxy` mode.

To deploy, merge to `main` on GitHub, then:

```sh
ssh snare "cd ~/gartloch-org && git pull --ff-only && docker compose up -d --build"
curl https://gartloch.org/api/health
```

The build takes a few minutes. The container runs `prisma migrate deploy` on start, so
committed migrations apply automatically; check `docker compose logs app` for the result.
`deploy.sh` in the repo is the generic version for other hosts and does a full
`docker compose down` first; the command above avoids that downtime.

## Things that will catch you out

- **Uploads are default-deny.** `src/app/uploads/[...path]/route.ts` serves only the
  `branding`, `hero` and `media` subdirectories publicly, and `library` after an access check.
  Files at the uploads root are treated as registration documents (member managers only).
  Any new upload subdirectory returns 404 until it is added there with its own rule.
- **The public calendar feed is untargeted events only.** `/api/calendar.ics` without a token
  must never include an event, or an event in a project, that has role or tier targeting.
  Members get targeted events through their personal `?token=` feed.
- **Exported functions in `"use server"` files are public endpoints.** Every export in
  `src/lib/actions/` needs its own auth check, including read-only getters.
- **Migrations are hand-checked.** Do not trust `prisma migrate dev` to produce a clean diff
  without first confirming `prisma/schema.prisma` matches the committed migrations.
