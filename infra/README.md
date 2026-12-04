# infra

AWS CDK app (Python) for the backend (PRD §8.2). Five stacks per stage, named
`GymScheduler-<stage>-<Stack>`:

| Stack | What |
|---|---|
| `Data` | DynamoDB table `PK`/`SK` (on-demand, point-in-time recovery, TTL on `expiresAt` for old jobs) |
| `Auth` | Cognito user pool: admin-created users only, passkey or password sign-in, optional TOTP (no SMS), managed login domain, SPA client (code + PKCE, 1 h access token, 30-day refresh) |
| `Solver` | SQS jobs queue → solver Lambda (container image with OR-Tools, 2 GB, 120 s) → DLQ after 2 receives |
| `Api` | HTTP API, Cognito JWT authorizer on every route, one API Lambda (zip, no OR-Tools), CORS limited to the configured origins, throttling |
| `Monitoring` | Alarms on DLQ messages and on errors of both Lambdas → SNS topic (optional e-mail) |

The frontend stack (S3 + CloudFront) comes with the UI in Phase 3.

## Prerequisites

New to AWS? Follow [docs/aws-setup.md](../docs/aws-setup.md) first: it walks through the
account, sign-in, tools, deploy, demo and tear-down step by step.


- An AWS account you own, with the AWS CLI signed in (for example `aws sso login`, or
  short-lived credentials from IAM Identity Center). Never put access keys in the repo.
- Docker running (the solver image is built locally and pushed to ECR by CDK).
- `uv`, Node.js 22 (for `npx aws-cdk`).
- Region: `eu-central-1` (Frankfurt), for GDPR (PRD §7).

## Deploy from scratch

```bash
make build-lambda
```

```bash
cd infra && npx aws-cdk@2 bootstrap aws://<ACCOUNT_ID>/eu-central-1
```

```bash
cd infra && npx aws-cdk@2 deploy --all -c alarmEmail=<you@example.com>
```

Useful context values (`-c key=value`): `stage` (default `dev`), `alarmEmail`,
`callbackUrls` (comma-separated, default `http://localhost:5173/`), `domainPrefix`
(Cognito login domain, default `gymsched-<stage>-<account>`), `retainData=true` (keep the
table and user pool on destroy; use it for prod).

The outputs give `TableName`, `UserPoolId`, `UserPoolClientId`, `LoginDomain` and `ApiUrl`.

Seed the defaults (shift types, staffing curve and settings; the API also does this on
first use, and running it twice changes nothing):

```bash
uv run python -m scheduler_backend.seed --table <TableName>
```

## The manager's account

Self sign-up is off. Create the one user once (Cognito e-mails a temporary password):

```bash
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username <email> --user-attributes Name=email,Value=<email> Name=email_verified,Value=true --desired-delivery-mediums EMAIL
```

Sign in once with the temporary password and choose a new one (14+ characters), then
turn on the authenticator-app code:

```bash
uv run python scripts/api_demo.py setup-totp --client-id <UserPoolClientId> --username <email>
```

From then on a password sign-in also asks for the 6-digit code. The **passkey**
(Face ID on the iPhone, synced through iCloud Keychain) is added on the managed login
page after signing in; this is wired up and tested end to end with the web app in Phase 3.
A passkey sign-in needs no code: the passkey itself is the second factor.

### Break-glass (lost phone or forgotten password)

Run with administrator credentials on the AWS account:

```bash
aws cognito-idp admin-set-user-password --user-pool-id <UserPoolId> --username <email> --password '<new temporary password>' --no-permanent
```

```bash
aws cognito-idp admin-set-user-mfa-preference --user-pool-id <UserPoolId> --username <email> --software-token-mfa-settings Enabled=false,PreferredMfa=false
```

```bash
aws cognito-idp admin-user-global-sign-out --user-pool-id <UserPoolId> --username <email>
```

Then sign in with the temporary password, set a new one, and run `setup-totp` again.
Old passkeys can be removed from the account page after signing in.

## Check the deployment

```bash
uv run python scripts/api_demo.py --api <ApiUrl> --client-id <UserPoolClientId> --username <email>
```

It signs in, adds 15 fake trainers, records a sick day, generates a month (polling the
job), runs "who can cover?", publishes week 1 and downloads its CSV.

## Tear down

```bash
cd infra && npx aws-cdk@2 destroy --all
```

With the default `dev` stage everything is removed, including the table, the user pool
and the log groups. The CDK bootstrap stack and its ECR/S3 assets stay; delete
`CDKToolkit` in CloudFormation if you want those gone too.

## Tests

`uv run pytest infra` synthesises all stacks and checks the security settings (JWT on
every route, no SMS MFA, admin-only sign-up, least-privilege IAM, DLQ, PITR).
