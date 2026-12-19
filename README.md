<div align="center">

# JitsiDeck

**Lightweight, fast self-hosted web management panel for Jitsi Meet**

*Frosted Glass UI · Direct 1-on-1 Contact Calling · Enterprise OIDC SSO & LDAP/AD · Custom RBAC Roles · Proxy-Free Jitsi Monitoring · TURN/STUN UI*

[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B%20%7C%2024%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED?logo=docker&logoColor=white)](docker/docker-compose.yml)
[![Jitsi Meet](https://img.shields.io/badge/Jitsi%20Meet-Prosody%20JWT-1D76BA?logo=jitsi&logoColor=white)](https://jitsi.org/)
[![Security](https://img.shields.io/badge/Secrets-AES--256--GCM-0F172A)](server/src/services/crypto.service.ts)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate)](LICENSE)

[Interface](#-interface) · [Why JitsiDeck](#-why-jitsideck) · [Architecture](#-architecture-overview) · [Call Media Flow](#-how-calls-and-media-streams-work) · [Quick Start](#-quick-start-in-2-minutes) · [Comparison](#-comparison-with-alternatives) · [Security](#-security-out-of-the-box)

</div>

---

## 🖼 Interface

<div align="center">
  <b>Rooms Dashboard & Quick-Call Bar</b><br/><br/>
  <img src="docs/screenshots/rooms-dashboard.png" alt="JitsiDeck Rooms Dashboard — Frosted Glass UI" width="100%" />
</div>

<br/>

<table>
  <tr>
    <td width="50%" align="center">
      <b>Direct Jitsi Module Monitoring (Proxy-Free)</b><br/>
      <img src="docs/screenshots/jitsi-modules.png" alt="Jitsi Modules Health Monitor — Web, Prosody, Jicofo, JVB" />
    </td>
    <td width="50%" align="center">
      <b>Default Room Settings & Jitsi Toolbar Builder</b><br/>
      <img src="docs/screenshots/room-defaults.png" alt="Default Room Configuration and Jitsi Toolbar Buttons" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <b>TURN / STUN Relay Settings (coturn HMAC-SHA1)</b><br/>
      <img src="docs/screenshots/turn-stun.png" alt="WebRTC TURN and STUN Settings with Live Tester" />
    </td>
    <td width="50%" align="center">
      <b>Flexible Roles (CRUD RBAC + SSO/LDAP Group Mapping)</b><br/>
      <img src="docs/screenshots/roles-rbac.png" alt="Role-Based Access Control Management" />
    </td>
  </tr>
</table>

---

## ✨ Why JitsiDeck

Self-hosted **Jitsi Meet** excels at WebRTC audio and video, but out of the box it lacks room management, role-based access control, branded themes, enterprise SSO/LDAP, and module health visibility. **JitsiDeck** adds all of that while staying ultra-lightweight and effortless to operate:

- **Minimal Frosted Glass UI** — crisp, distraction-free interface with instant responsiveness, a live active-calls counter in the header, multi-language support (switchable in **Settings → Profile**), and an unobtrusive alert indicator that appears only when a Jitsi module has an issue.
- **Quick Calls + Reusable Rooms** — permanent rooms and temporary rooms (auto-removed 15 minutes after the last participant leaves), optional direct guest URLs (`/meeting/<slug>`) without sign-in, and revocable role-based invite links (`/join/<code>`).
- **Contacts, Live Presence & Direct 1-on-1 Calls** — side-by-side Rooms and Contacts workspace with live **Online / Busy / Offline** filters, instant 1-on-1 P2P audio/video calls, soft Web Audio ringtone, and **100% self-hosted PWA + W3C Web Push (VAPID / RFC 8291)** that wakes desktop browsers and **iPhone Home Screen (iOS 16.4+) PWAs** even when locked or closed.
- **Complete Jitsi Room Configuration** — 4 organized tabs covering video/audio codecs (`AV1`, `VP9`, `VP8`, `H.264`), P2P, Simulcast, Prejoin, Lobby, custom 30-button Jitsi toolbar presets, custom room background images, theme colors, plus **global Default Room settings** applied automatically to quick calls and new rooms.
- **Enterprise Auth Out of the Box (SSO + LDAP / Active Directory)** — local username accounts, **OpenID Connect (OIDC + PKCE S256 + JWKS)**, and **LDAP / Active Directory** (`LDAPS` / `StartTLS`, Service Bind and Direct Bind) with **priority-ordered group-to-role mapping**.
- **Dynamic RBAC with Roles CRUD** — built-in and custom roles with 7 granular permissions applied live, paired with strict **Prosody JWT** enforcement (`HS256` / `RS256`) so guests can never hijack moderation or end a meeting for everyone.
- **Proxy-Free Jitsi Module Monitoring (No `docker.sock`)** — directly probes `Jitsi Web`, `Prosody` (`WebSocket`, `BOSH`, `XMPP :5222`), `Jicofo` (version, operational JVB bridges, active conferences), and `JVB` (Prometheus `/metrics`: conferences, participants, live bitrate, `stress`, RTT, packet loss). Works with any reverse proxy or cluster topology.
- **WebRTC TURN / STUN (`coturn`) Management in UI** — supports time-limited `HMAC-SHA1 REST` credentials and static credentials, includes a live connectivity tester (`TCP/TLS` + `UDP RFC 5389 STUN Binding Request`), and automatically injects `iceServers` into Jitsi `configOverwrite`.
- **Tiny Footprint** — the panel runs on Node.js built-in `node:sqlite` (zero external database dependencies) using **~45 MB RAM**; the full 6-container stack (Caddy + JitsiDeck + Jitsi Web/Prosody/Jicofo/JVB) idles at **< 800 MB RAM**.

---

## 🏗 Architecture Overview

JitsiDeck is reverse-proxy agnostic: `docker-compose.yml` bundles **Caddy 2** with automatic Let's Encrypt HTTPS for one-command setups, or you can run the standalone panel behind Nginx, Traefik, or HAProxy.

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        U1["Member / Host\n(Browser)"]
        U2["External Guest\n(/meeting/slug or /join/code)"]
    end

    subgraph Proxy["Your Reverse Proxy (Caddy 2 bundled or Nginx / Traefik)"]
        P443[":443 HTTPS\nPanel + API + WSS"]
        P8443[":8443 HTTPS\nJitsi Meet Web + XMPP WSS"]
    end

    subgraph Panel["JitsiDeck (~45 MB RAM)"]
        UI["React 19 SPA\nFrosted Glass UI"]
        API["Fastify API + WebSocket\n(single-use tickets)"]
        DB[("SQLite (node:sqlite)\nSecrets: AES-256-GCM")]
        JWT["Prosody JWT Engine\n(HS256 / RS256)"]
        MON["Module Health Monitor\n(proxy-free, no docker.sock)"]
    end

    subgraph Jitsi["Self-Hosted Jitsi Core"]
        WEB["jitsi-web (:80)"]
        PROS["jitsi-prosody (:5280 / :5222)\nXMPP · JWT · Lobby"]
        JIC["jitsi-jicofo (:8888 REST)\nConference Focus"]
        JVB["jitsi-jvb (:8080 / 10000 UDP)\nWebRTC SFU Media Router"]
    end

    subgraph Corp["Enterprise Integrations (Optional)"]
        IDP["OIDC SSO\n(Keycloak / Authentik / Entra ID)"]
        LDAP["LDAP / Active Directory\n(LDAPS / StartTLS)"]
        TURN["coturn TURN / STUN\n(HMAC-SHA1 / TLS 443)"]
    end

    U1 & U2 -->|HTTPS / WSS| P443
    U1 & U2 -->|IFrame + XMPP WSS| P8443
    U1 & U2 -.->|WebRTC UDP 10000| JVB
    U1 & U2 -.->|Strict NAT Fallback| TURN

    P443 --> UI & API
    P8443 --> WEB
    API --> DB
    API --> JWT
    API <-->|PKCE S256 / JWKS| IDP
    API <-->|Bind & Groups| LDAP

    WEB <--> PROS
    PROS <--> JIC
    JIC <--> JVB
    MON -.->|Direct HTTP / TCP Probes| WEB & PROS & JIC & JVB
    MON -.->|UDP STUN / TLS Probe| TURN
```

---

## 📡 How Calls and Media Streams Work

Media flows follow a fast **hybrid WebRTC topology**, keeping 100% of traffic inside your own infrastructure:

```mermaid
flowchart TD
    START(["Participants join a room"]) --> SIG["Signaling (chat, moderation, SDP/ICE)\nAlways via your jitsi-prosody (WSS + JWT)"]
    SIG --> COUNT{"How many participants\nand is P2P enabled?"}

    COUNT -->|"2 participants + P2P enabled\n(default)"| P2P["Direct Browser ↔ Browser (P2P)\nDTLS-SRTP · Server never sees media"]
    P2P -->|"Direct NAT traversal fails"| JVB
    COUNT -->|"3+ participants\nor P2P disabled in room"| JVB["Your jitsi-jvb Media Server (SFU)\nUDP 10000 · Zero transcoding · Simulcast"]

    JVB -->|"Client blocks UDP 10000\nor Force Relay is enabled"| TURN["Your TURN Server (coturn)\nTCP/TLS 443 or 5349 · HMAC-SHA1"]

    style P2P fill:#ecfdf5,stroke:#10b981,color:#065f46
    style JVB fill:#eff6ff,stroke:#3b82f6,color:#1e3a8a
    style TURN fill:#fffbeb,stroke:#f59e0b,color:#92400e
```

- **Want server-relayed calls even for 1-on-1** (e.g., to keep participant IPs hidden from each other)? Disable **Direct P2P for 1-on-1** in **Settings → Rooms** (default for all new rooms).
- **Users behind restrictive corporate firewalls?** Configure your `coturn` server in **Settings → Jitsi Server → TURN / STUN** — JitsiDeck derives time-limited HMAC credentials per join and passes them straight into Jitsi.

---

## 🔐 Authentication, Group Mapping & Prosody JWT Flow

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant P as JitsiDeck API
    participant EXT as OIDC SSO / LDAP (AD)
    participant PROS as Prosody (Jitsi)

    U->>P: Sign in (Local login, LDAP, or SSO button)
    alt External Identity Provider (OIDC / LDAP)
        P->>EXT: Verify credentials & fetch group memberships
        EXT-->>P: User profile + groups (DN / CN / claims)
        P->>P: Evaluate priority Group → Role mapping rules
    end
    P-->>U: Session JWT (with tv = token_version claim)

    U->>P: POST /api/rooms/:slug/join-token
    P->>P: Check RBAC permissions & sign Prosody JWT (HS256/RS256)
    P-->>U: Prosody JWT (moderator: true/false) + configOverwrite + TURN ICE
    U->>PROS: Join conference with signed JWT
    PROS->>PROS: Verify signature, room claim, affiliation & lobby_bypass
    PROS-->>U: Conference joined (guests cannot end call for everyone)
```

---

## 📊 Comparison with Alternatives

| Feature | **JitsiDeck** | Vanilla Jitsi Meet | BigBlueButton + Greenlight | Nextcloud Talk |
|---|:---:|:---:|:---:|:---:|
| **UI / UX** | Minimal Frosted Glass | Basic landing page | Classroom portal | Bundled inside Nextcloud |
| **Full-Stack Deployment** | **3 commands (Docker)** | Manual JWT & config setup | Heavy stack (4–8+ GB RAM) | Requires Nextcloud + HPB |
| **Panel Footprint** | **~45 MB RAM (SQLite)** | — | PostgreSQL + Rails + Redis | PHP + DB + HPB |
| **OIDC SSO + LDAP / AD** | ✅ UI + priority group mapping | ❌ No built-in UI | Partial (env configs) | Via Nextcloud apps |
| **Custom Roles (CRUD RBAC)** | ✅ 7 permissions + group rules | ❌ None | Limited | Via Nextcloud groups |
| **Room Settings & Branding** | ✅ All Jitsi options + defaults + bg | Config files only | Basic | Basic |
| **Guest Join Without Sign-In** | ✅ `/meeting/<slug>` or `/join` | Only if fully open | ✅ | ✅ |
| **Jitsi Module Monitoring** | ✅ Direct (no proxy / `docker.sock`) | ❌ None | External exporter | ❌ |
| **TURN / STUN UI + Tester** | ✅ `coturn` HMAC + live probe | Manual `.env` / Lua edits | Server configs only | Admin settings |

---

## 🚀 Quick Start in 2 Minutes

### Option 1. Full Stack with Automatic HTTPS (Recommended)

Includes **Caddy 2 (Let's Encrypt)** + **JitsiDeck** + **Jitsi Web** + **Prosody JWT** + **Jicofo** + **JVB**.

#### 1. Prerequisites & Firewall Ports
- Linux host with **Docker** and **Docker Compose v2** (2 vCPU / 2 GB RAM minimum).
- DNS A record for your domain (`calls.example.com`) pointing to your server's public IP.
- Open/forward these 4 ports:

| Port | Protocol | Purpose |
|---|---|---|
| `80` | TCP | Automatic Let's Encrypt ACME verification & HTTPS redirect |
| `443` | TCP + UDP | **JitsiDeck** Web Panel (`https://calls.example.com`, HTTP/2 & HTTP/3) |
| `8443` | TCP | **Jitsi Meet** Web + XMPP WebSocket (`https://calls.example.com:8443`) |
| `10000` | **UDP** | **JVB** WebRTC media traffic (audio, video, screen share) |

#### 2. Deploy in 3 Commands

```bash
# 1. Clone the repository
git clone https://github.com/Aki-shin/jitsideck.git
cd jitsideck

# 2. Generate docker/.env with strong random secrets
#    Usage: ./scripts/init-env.sh <DOMAIN> <PUBLIC_IP> [LAN_IP_FOR_SPLIT_HORIZON]
./scripts/init-env.sh calls.example.com 203.0.113.10

# 3. Build and start the stack
docker compose -f docker/docker-compose.yml up -d --build
```

`init-env.sh` generates all cryptographic secrets automatically and prints the initial admin login and password. Once running, open:
- **Web Panel**: `https://calls.example.com`
- **Module Health Monitor**: `https://calls.example.com/settings?tab=server` (all 4 modules should report `OK`).

> **Important:** Back up your `docker/.env` securely — `APP_JWT_SECRET` derives the `AES-256-GCM` encryption key used to protect stored secrets (Prosody JWT, OIDC, LDAP, TURN) in SQLite.

---

### Option 2. Standalone Panel on Top of an Existing Jitsi Server

Already running Jitsi Meet behind Nginx, Traefik, Caddy, or HAProxy? Run only JitsiDeck:

```bash
cp .env.example .env
# Edit .env with your JITSI_DOMAIN, JITSI_JWT_APP_ID, JITSI_JWT_APP_SECRET, and optional module URLs
docker compose -f docker/docker-compose.panel.yml up -d --build
```

The panel listens on `127.0.0.1:4000` — reverse proxy it with WebSocket support (`/ws`) and `X-Real-IP` forwarding.

Recommended settings on your existing Jitsi stack for strict host moderation and direct Jicofo monitoring:
```env
ENABLE_AUTH=1
ENABLE_GUESTS=0
AUTH_TYPE=jwt
JWT_ALLOW_EMPTY=0
ENABLE_AUTO_OWNER=0
ENABLE_MODERATOR_CHECKS=1
JICOFO_ENABLE_REST=1
JICOFO_ENABLE_HEALTH_CHECKS=1
```

---

### Option 3. Local Development (Without Docker)

Requires **Node.js 22.13+ / 24 LTS** (uses built-in `node:sqlite` — no native C++ build tools needed):

```bash
cp .env.example .env
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Backend API (Fastify): `http://localhost:4000`
- Default demo admin (when `SEED_DEMO_DATA=true`): username `admin`, password `admin12345`.

---

## 🛡 Security Out of the Box

| Control | Implementation |
|---|---|
| **Encrypted Secrets at Rest** | `AES-256-GCM` (HKDF-derived key from `APP_JWT_SECRET`) for Prosody JWT, Webhook, TURN, OIDC, and LDAP secrets in SQLite |
| **Instant Session Revocation** | `tv` (`token_version`) JWT claim — password change, admin reset, or account deactivation immediately invalidates prior tokens |
| **Authenticated WebSockets** | Single-use 30-second opaque tickets (`POST /api/auth/ws-ticket`); unauthenticated `/ws` connections are rejected (`4401`) |
| **Strict Dynamic CORS** | Allows only `APP_PUBLIC_URL` and the configured Jitsi origin |
| **Spoof-Proof Rate Limiting** | Prefers trusted `X-Real-IP` set by your reverse proxy over spoofable `X-Forwarded-For` |
| **Clickjacking & Transport** | `HSTS`, `X-Frame-Options: SAMEORIGIN`, and strict `CSP frame-ancestors` on `:443` and `:8443` |
| **Host Privilege Protection** | Guests never receive `owner`/`moderator` JWT claims and cannot end calls for everyone |
| **Zero Host Privileges** | Module monitoring uses pure HTTP/TCP probes — never mounts `/var/run/docker.sock` |

### Automated Daily SQLite Backup (Cron)

All panel state lives in `/app/data/jitsideck.db`. Add a hot daily backup at 03:30 via `crontab -e`:

```cron
30 3 * * * docker exec jitsideck-panel node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/app/data/jitsideck.db');db.exec(\"VACUUM INTO '/tmp/backup.db'\");" && docker cp jitsideck-panel:/tmp/backup.db /opt/jitsideck/backups/jitsideck-$(date +\%F).db && docker exec jitsideck-panel rm -f /tmp/backup.db
```

---

## 📁 Project Structure

```text
jitsideck/
├── packages/shared/       # Shared TypeScript types, RBAC permissions, and Jitsi configOverwrite builder
├── server/                # Fastify + TypeScript + node:sqlite + WebSockets + JWT/OIDC/LDAP/TURN/Monitors
├── client/                # React 19 + Vite + Tailwind CSS v4 (Frosted Glass UI) + i18n + Jitsi IFrame API
├── docker/
│   ├── docker-compose.yml       # Full stack: Caddy + JitsiDeck + Jitsi (Web, Prosody, Jicofo, JVB)
│   ├── docker-compose.panel.yml # Standalone JitsiDeck panel for existing Jitsi deployments
│   ├── caddy/Caddyfile          # Automatic HTTPS + security headers for :443 and :8443
│   └── .env.example             # Production environment template
├── docs/screenshots/      # UI screenshots for README
├── scripts/
│   └── init-env.sh        # One-command secure docker/.env generator
└── Dockerfile             # Multi-stage production image (Node 24 slim + healthcheck)
```

---

## 🧪 Testing & Building

```bash
npm run typecheck   # Type-check shared + server + client
npm run test        # Integration tests: API, RBAC, Prosody JWT, OIDC/LDAP, TURN, module monitor
npm run build       # Production build for all workspaces
```

## 📄 License

Distributed under the [MIT License](LICENSE).
