# compressor-log

compressor-log is a multi-tenant app, hosted or self-hosted, that tracks high-pressure breathing-gas equipment: compressors, booster pumps, and nitrox membrane systems. It records hour meters, filtration stacks, filter cartridges, maintenance, fills, and the cost of each fill. An organization that operates 2 to 10 compressors is the typical user.

## Prerequisites

- Docker with Docker Compose v5.7.1. This is the version that the first start used.
- uv, to run the backend commands on your host.
- Node 24 and pnpm, to run the web commands on your host.

## First start

Run these commands from the repository root.

```bash
cp .env.example .env
docker compose up --build --wait
```

The command starts the database, Redis, Mailpit, the API, the worker, and the web app. The service `migrate` runs the database migrations and then exits with code 0.

| Address | Content |
| --- | --- |
| `http://localhost:5173` | The web app. It shows "API: ok" when the API works. |
| `http://localhost:8000/api/v1/health/` | The health check of the API. |
| `http://localhost:8000/api/docs/` | The API documentation page. |
| `http://localhost:8025` | The Mailpit inbox. It shows each email that the stack sends. |

To stop the stack, run `docker compose down`.

WARNING: This deletes the development database. Use `docker compose down -v` only when you want to remove the data volume.

```bash
docker compose down -v
```

## Tests in compose

Start the stack first. Then run these commands.

```bash
docker compose run --rm api pytest
docker compose run --rm web pnpm test
```

## Variables

Compose reads the file `.env`. Compose publishes each port on `127.0.0.1` only.

| Variable | Default | Use |
| --- | --- | --- |
| `DJANGO_DEBUG` | `true` | Turns on the Django debug mode. |
| `DJANGO_SECRET_KEY` | empty | The Django secret key. An empty value is permitted only when `DJANGO_DEBUG` is `true`. |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | The host names that the API accepts. Compose adds `api` for the web proxy. |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | `compressor_log` | The database name, user, and password. |
| `POSTGRES_HOST` | `localhost` | The database host. Compose sets `db` for the containers. |
| `POSTGRES_PORT` | `5432` | The database port on your host. |
| `REDIS_PORT` | `6379` | The Redis port on your host. |
| `CELERY_BROKER_URL` | `redis://localhost:6379/0` | The Redis address of the worker. Compose sets `redis://redis:6379/0` for the containers. |
| `EMAIL_HOST` | `localhost` | The SMTP server. Compose sets `mailpit` for the containers. |
| `EMAIL_PORT` | `25` | The SMTP port. Compose sets `1025` for the containers. |
| `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD` | empty | The SMTP user and password. |
| `EMAIL_USE_TLS` | `false` | Turns on TLS for the SMTP connection. |
| `DEFAULT_FROM_EMAIL` | `compressor-log@localhost` | The sender address of each email. |
| `MAILPIT_PORT` | `8025` | The Mailpit inbox port on your host. |
| `MAILPIT_SMTP_PORT` | `1025` | The Mailpit SMTP port on your host. |
| `NUM_PROXIES` | `0` | The count of proxies in front of the API. With `0`, each request limit uses the address of the direct client and ignores `X-Forwarded-For`. Issue #20 sets the real count for production. |
| `SAAS_MODE` | `false` | Turns on the features of the hosted service. |
| `FRONTEND_URL` | `http://localhost:5173` | The address of the web app. Email links and the CSRF check use it. Compose sets it from `WEB_PORT`. |
| `API_PORT` | `8000` | The API port on your host. |
| `WEB_PORT` | `5173` | The web app port on your host. |

If a port is busy, set another value for the port variable in `.env`. Then run `docker compose up --build --wait` again.

If you change `API_PORT`, set `VITE_API_PROXY_TARGET` to the new address for the host commands of the Web section. If you change `REDIS_PORT`, change the port in `CELERY_BROKER_URL`.

## Changelog

Each pull request needs a towncrier fragment in `changes/`. Name the file `<number>.<type>`, for example `34.added`. Write one item on one line. CI fails when the fragment is missing.

## Backend

Run these commands from the repository root. Docker must run on your machine.

```bash
cp .env.example .env
docker compose up -d db redis
cd backend
uv sync
uv run --env-file ../.env python manage.py migrate
uv run --env-file ../.env python manage.py runserver
uv run --env-file ../.env pytest
uv run --env-file ../.env mypy .
uv run ruff check . && uv run ruff format --check .
```

The settings read the process environment only. The `uv run --env-file` option loads `.env` for a host command.

### API schema

The API schema is at `http://localhost:8000/api/schema/`. The API documentation page is at `http://localhost:8000/api/docs/`. The page loads Swagger UI from `cdn.jsdelivr.net`, so it needs internet access.

The file `openapi/schema.yaml` holds the schema. After you change an endpoint, run this command. Then commit the file. CI fails when the file is not current.

```bash
cd backend
uv run --env-file ../.env python manage.py spectacular --file ../openapi/schema.yaml --validate --fail-on-warn
```

`SAAS_MODE` is `false` by default. `GET /api/v1/config/` returns its value.

### Worker

Start the Celery worker in a second terminal. The `redis` service must run.

```bash
cd backend
uv run --env-file ../.env celery -A config worker -l info
```

If you change `REDIS_PORT`, change the port in `CELERY_BROKER_URL` to the same value.

### Email

The API queues each email in Redis. The worker sends it to the SMTP server. The worker must run to send email.

Compose starts Mailpit. Mailpit keeps each email in memory and shows it at `http://localhost:8025`. To send a test email, run this command.

```bash
docker compose exec api python manage.py sendtestemail you@example.com
```

### Account API

The account API is at `/api/auth/browser/v1/`. It handles sign-up, email verification, login, logout, and password reset. It is not in `openapi/schema.yaml`.

- Sign-up needs `SAAS_MODE=true`. If `SAAS_MODE` is `false`, sign-up returns 403.
- A user must verify the email address before the first login. A self-hosted install needs working SMTP, because a user from `createsuperuser` also gets a verification email at the first login through the API.
- Set `FRONTEND_URL` to the address of the web app. The links in the emails and the CSRF check use it.
- The API accepts a session cookie with a CSRF token only. It does not accept HTTP Basic.
- If `FRONTEND_URL` starts with `https://`, the session cookie and the CSRF cookie get the `Secure` flag. A browser does not send a `Secure` cookie over plain HTTP.
- The API does not change the email address or the password of a logged-in user. Those endpoints return 404.

### Org API

The org API is at `/api/v1/orgs/`. It needs a logged-in user.

- `GET /api/v1/orgs/` lists the active orgs of the user. Each org shows the `role` of the user.
- `GET /api/v1/orgs/<org_id>/` returns one org. Each role can read it.
- `PATCH /api/v1/orgs/<org_id>/` changes the org settings. Only the Owner can use it.
- `PUT` and `POST` return 405.
- `DELETE /api/v1/orgs/<org_id>/` turns the org off. Only the Owner can use it. The org and its rows stay in the database.
- A turned-off org returns 404 for each member, and it is not in the org list.
- `POST /api/v1/orgs/<org_id>/transfer-ownership/` with `member_id` makes another member the Owner. The old Owner becomes an Admin. Only the Owner can use it.
- `POST /api/v1/orgs/<org_id>/leave/` removes the membership of the user. The Owner cannot leave.
- `GET /api/v1/orgs/<org_id>/invites/` lists the open invites. Only an Admin or the Owner can use it.
- `POST /api/v1/orgs/<org_id>/invites/` with `email` and `role` sends an invite. The role is `admin` or `operator`. An address that belongs to a member returns 400. A new invite replaces the open invite of that address.
- The email goes out after the database commit. The link is `FRONTEND_URL` and `/accept-invite/<token>`. The database holds only the hash of the token.
- `DELETE /api/v1/orgs/<org_id>/invites/<id>/` revokes an open invite. Only an Admin or the Owner can use it.
- `POST /api/v1/orgs/<org_id>/invites/<id>/resend/` sends an open invite again. It makes a new token and a new expiry. The old link stops. Only an Admin or the Owner can use it.
- A revoked, used, or expired invite returns 404 on both endpoints.
- One user can send 30 invites each hour. Each `POST` counts, also a `POST` that returns 400. A send again counts in the same limit.
- A user who is not a member of the org gets 404.
- `POST /api/v1/invites/lookup/` with `token` shows an invite to the person who holds the link. This endpoint is public and needs no login. It returns `org_name`, `email`, `role`, and `account_exists`.
- The token is in the body, so the access log does not hold it. A `GET` returns 405.
- Lookup returns 404 with the same text in each of these cases. The token is unknown, expired, revoked, or used. The org is turned off. The sender is not an Owner or an Admin of the org now.
- The user who sends an invite again becomes the sender. A resent invite works while that user is an Owner or an Admin.
- One client address can make 20 lookups each minute. The 21st returns 429.
- `POST /api/v1/invites/accept/` with `token` makes the person a member. It returns `org_id` and `role`. The role is the role of the invite. A person who is already a member keeps the current role. The request needs the CSRF token.
- A person with no account sends `password`, and can send `first_name` and `last_name`. The endpoint makes the account with a verified email address and logs the person in. A weak or missing password returns 400.
- A person who is logged in with another address gets 403 with the code `wrong_account`. The session does not change. A request with no login, for an address that has an account, gets 403 with the code `login_required`.
- A closed invite returns 404, as in lookup. A second accept of the same token returns 404. One client address, or one logged-in user, can make 10 accepts each minute.

### Tenant data

Each record of an organization holds an `org`. The API serves the record under `/api/v1/orgs/<uuid:org_id>/`. The code is in `backend/orgs/tenancy.py`. Follow these rules for each new feature that stores tenant data.

- Make a tenant model inherit from `OrgScopedModel`.
- Make a tenant view inherit from `OrgScopedView`.
- Make a view that reads no tenant record, such as the owner transfer view, inherit from `OrgView`.
- Put `<uuid:org_id>` in the URL of a tenant view.
- Do not replace `get_queryset` or `get_object` without `for_org`.
- Do not replace `perform_create` or `perform_update` without `org=self.org`.
- Pass `org=self.org` when a custom `@action` saves a serializer. An `@action` does not call `perform_create` or `perform_update`.
- Use `OrgScopedRelatedField` for a serializer field that points to a tenant record.
- Set `write_role = Role.OPERATOR` for operational data. Operational data is fills, readings, installs, and maintenance events.
- Keep the default `write_role = Role.ADMIN` for managed data.
- Add isolation tests for each endpoint of the feature.

The test in `backend/tests/test_org_routes.py` calls each route with `<uuid:org_id>` as a non-member. It needs no change for a new route. The route test does not prove the isolation of a detail route, because the record in the URL does not exist. The isolation tests of the feature prove it.

## Web

Run these commands from the repository root. Node 24 and pnpm must be on your machine.

```bash
cd web
pnpm install
pnpm dev
```

`pnpm dev` starts the web app at `http://localhost:5173`. The API must run at `http://localhost:8000`.

To run the tests and the checks, use a second terminal.

```bash
cd web
pnpm test
pnpm lint && pnpm format:check && pnpm typecheck
```

Vite forwards each request for `/api` to the API. To use another API address, set `VITE_API_PROXY_TARGET` before you run `pnpm dev`.

The web app has two pages. The login page is at `/login`. The home page is at `/` and needs a login. An anonymous visitor of a page that needs a login goes to `/login`. After a good login, the app returns to that page.

To log in during development, make a user first. This command makes the organization "Blue Hole Divers" with three verified users. The password of each user is `Dive-shop-2026`.

```bash
docker compose exec -T api python manage.py shell -c "
from accounts.models import User
from allauth.account.models import EmailAddress
from orgs.models import Membership, Org
org = Org.objects.create(name='Blue Hole Divers')
for email, role in [('owner@example.com', 'owner'), ('admin@example.com', 'admin'), ('op@example.com', 'operator')]:
    user = User.objects.create_user(email, 'Dive-shop-2026')
    EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
    Membership.objects.create(org=org, user=user, role=role)
"
```

Open `http://localhost:5173` and log in as `owner@example.com`. The home page shows your email address and a "Log out" button.

The web app calls the API through a typed client. The file `web/src/api/schema.d.ts` holds the types. After you change `openapi/schema.yaml`, run this command. Then commit the file. CI fails when the file is not current.

```bash
cd web
pnpm generate:api
```
