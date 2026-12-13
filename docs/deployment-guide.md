# Deployment & Operational Guide

## 1. Local Development via Docker Compose

The simplest way to run all 4 independent applications along with their dedicated databases is Docker Compose:

```bash
# 1. Clone repository & copy environment templates
cp .env.example .env

# 2. Build and launch all containers
docker-compose up --build
```

### Services & Port Mappings:
| Service | Technology | Port | URL |
| :--- | :--- | :--- | :--- |
| **Web Frontend** | Next.js 16 | 3000 | `http://localhost:3000` |
| **Core ERP API** | Node.js / Express | 4000 | `http://localhost:4000` |
| **AI Backend** | Python FastAPI | 8000 | `http://localhost:8000` |
| **Voice Assistant** | Python FastAPI | 8050 | `http://localhost:8050` |
| **ERP PostgreSQL** | PostgreSQL 16 | 5432 | `localhost:5432` |
| **AI PostgreSQL** | PG + pgvector | 5433 | `localhost:5433` |
| **Voice PostgreSQL**| PostgreSQL 16 | 5434 | `localhost:5434` |
| **Redis** | Redis 7 | 6379 | `localhost:6379` |

---

## 2. Independent Manual Execution

Each application can also be executed standalone in development mode:

### 2.1 Frontend:
```bash
npm install
npm run dev
# Running on http://localhost:3000
```

### 2.2 Core ERP Backend:
```bash
cd apps/core-api
npm install
npm run dev
# Running on http://localhost:4000
```

### 2.3 AI Backend:
```bash
cd apps/ai-api
python -m venv venv
source venv/bin/activate # or venv\Scripts\activate on Windows
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
# Running on http://localhost:8000
```

### 2.4 Voice Assistant Backend:
```bash
cd apps/voice-api
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8050 --reload
# Running on http://localhost:8050
```

---

## 3. Database Backups

core-api copies the whole database, uploaded files included, to one file every day. Each file is read back from start to end before it counts as good. A super admin sees the list, and can make one by hand, in **System Monitoring → Backups**. Super admins are told in the bell when a backup fails or the last good one is two days old.

| Setting (core-api `.env`) | Default | Meaning |
| :--- | :--- | :--- |
| `BACKUP_ENABLED` | `true` | `false` switches the daily backup off |
| `BACKUP_TIME` | `02:30` | Dhaka time. A server that was off then makes the backup when it starts |
| `BACKUP_KEEP_DAYS` | `30` | Older files are deleted, but never the newest three |
| `BACKUP_DIR` | `backups` in the project | Where the files are written |
| `BACKUP_COPY_DIR` | empty | A second folder on **another** disk or machine. It must exist already |
| `BACKUP_DB_CONTAINER` | `erp-postgres` | Used only when `pg_dump` is not installed beside core-api |

With Docker Compose the files go to `./backups` on the host; set `BACKUP_FOLDER` to change it. Copy that folder to another machine with the host's own tools.

The files hold everybody's personal data and are not encrypted. Keep them private. The `.env` files are **not** in the backup. Without the same `HOSTEL_SECRET_KEY`, saved bKash credentials cannot be read after a restore and must be entered again.

### Getting data back

A restore fills a **new** database. It never writes over an existing one.

```bash
cd apps/core-api
npm run backup:restore -- ../../backups/cerims-20261212-023000.dump erp_db_restored

# in the production container
docker exec erp-core-api node dist/modules/backup/restore.js /backups/cerims-20261212-023000.dump erp_db_restored
```

Then stop core-api and voice-api, put the new name in `ERP_DATABASE_URL` and `VOICE_DATABASE_URL`, and start them again. Everything entered after the backup was made is not in it. On a new database server, start the database first; it needs the project's own PostgreSQL image, which includes pgvector.

Try a restore now and then, and delete the trial database afterwards.

---

## 4. Secrets and Sign-in

Before other people use the server, set long random values in the `.env` files. The examples in this repository are public.

| Value | Where | What changing it does |
| --- | --- | --- |
| `JWT_SECRET` | core-api | Everyone signs in again. |
| `SERVICE_SECRET_AI` | core-api and ai-api, the same value | Restart both. |
| `SERVICE_SECRET_VOICE` | core-api and voice-api, the same value | Restart both. |
| `HOSTEL_SECRET_KEY` | core-api | bKash details must be entered again, and everyone who uses two-step sign-in must set it up again. Change it before anyone switches two-step sign-in on. |

A random value: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

The demo accounts are made whenever the database is new and `NODE_ENV` is not `production`. Change their passwords or switch them off if they are in the database. The Security Center (`/admin/settings/security`) shows the super admin what is still unsafe.

### Someone forgot their password

"Forgot password?" on the sign-in page emails a link to the account's own address. It needs `EMAIL_USER`, `EMAIL_PASS` and `APP_PUBLIC_URL` (https in production) in core-api. An account without an email address needs an admin to add one first, under System → Users; the admin's own "reset password" goes by email too. No mail is ever sent to `institution.edu`, the address of the demo accounts, because that domain is not ours; give the super admin a real address.

### Someone lost their phone

1. They type one of their recovery codes instead of the six digits.
2. With no recovery code, an admin opens Security Center → Accounts → Lost phone, after making sure who is asking.
3. A super admin or the subscription's owner, whom nobody else can help, needs the server itself:

```bash
cd apps/core-api
npm run two-step:off -- <username>
# in the production container
node dist/modules/security/two-step-off.js <username>
```

---

## 5. Public Address and Messages

Set `APP_PUBLIC_URL` (core-api) to the https address people open, **before** printing certificates or ID cards: their QR codes contain it, and a printed code cannot be changed. The phone's location for drivers and browser push also work only over https (localhost excepted).

| Way to send | Where it is set up |
| --- | --- |
| Email | `EMAIL_USER` and `EMAIL_PASS` in core-api |
| SMS | the SMS gateway in core-api's `.env` |
| Browser push | Nothing to buy; the key is made by itself. Set `PUSH_CONTACT` to `mailto:` and an address the push services may write to |
| Telegram, WhatsApp | Each institution enters its own bot token or WhatsApp Business details in **Notification Center** |

`TELEGRAM_API_URL` and `WHATSAPP_API_URL` are only for tests or a proxy; leave them out. The tokens are stored encrypted with `HOSTEL_SECRET_KEY`.
