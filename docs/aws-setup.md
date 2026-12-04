# AWS from zero: first deploy of the Gym Staff Scheduler

A step-by-step guide for someone who has never used AWS. It ends with the Phase 2
check: deploy everything, run the demo against it, then remove it again.

Time: about 1–1.5 hours the first time. Cost: the test deploy should cost well under
$1 if you tear it down the same day. Left running and idle it is roughly $1–2 a month
(a few alarms and the stored solver image); the database, functions and login are
pay-per-use and the usage here is tiny. Step 3 sets an alert so nothing surprises you.

> **Golden rules**
> - Never paste passwords, 6-digit codes, authenticator secrets or AWS access keys into
>   a chat, an issue or the repo. Stack outputs (IDs, URLs) are fine to share.
> - You never need "access keys" in this guide. You sign in through the browser instead.
> - Always work in the **Europe (Frankfurt) `eu-central-1`** region (top-right of the console).

---

## Part A: the account (browser, ~20 min)

### 1. Create the AWS account

1. Go to <https://aws.amazon.com> and choose **Create an AWS account**.
2. Use an e-mail you control long-term (this becomes the **root user**, the master key of
   the account). Give the account a name, e.g. `gym-scheduler`.
3. AWS asks for a card and a phone check. Choose the **Basic (free)** support plan.
4. If AWS offers a choice between a **Free plan** (credits, account closes after
   ~6 months unless you upgrade) and a **Paid plan**, either works for this guide. With the
   free plan, remember to upgrade before it runs out or the account is closed.

### 2. Lock down the root user

The root user can do anything, including closing the account. Use it only for these
first steps.

1. Sign in as root at <https://console.aws.amazon.com>.
2. Top-right menu (your account name) → **Security credentials**.
3. **Multi-factor authentication (MFA)** → **Assign MFA device** → a passkey or an
   authenticator app (Google Authenticator, 1Password, …). Finish the setup.
4. Do **not** create access keys for root.

### 3. Set a spending alert

1. Search bar → **Billing and Cost Management** → **Budgets** → **Create budget**.
2. Pick the template **Monthly cost budget**, amount **$5**, your e-mail. Create.

AWS will e-mail you if the month is heading over $5.

### 4. Switch to Frankfurt

Top-right region menu → **Europe (Frankfurt) eu-central-1**. Check this every time you
open the console; most "where did my stuff go?" moments are the wrong region.

### 5. Create your everyday sign-in (IAM Identity Center)

This gives you a normal user with its own MFA that the terminal can sign in with through
the browser, instead of keys.

1. Search bar → **IAM Identity Center** → **Enable** (choose the organization instance if
   asked; that's the recommended one).
2. **Users** → **Add user**: username (e.g. your first name), your e-mail, name.
   Skip groups. Create.
3. **Permission sets** → **Create permission set** → **Predefined** →
   **AdministratorAccess**. Session duration: 8 hours. Create.
4. **AWS accounts** → tick your account → **Assign users or groups** → your user →
   the **AdministratorAccess** permission set → Submit.
5. Open the invitation e-mail, accept, choose a password and register MFA when asked.
6. Back in IAM Identity Center → **Settings** (or the dashboard): copy the
   **AWS access portal URL** (looks like `https://d-xxxxxxxxxx.awsapps.com/start`).
   You need it in Part C.

From now on, sign in through that portal URL, not as root.

---

## Part B: tools on your laptop (~20 min)

The deploy runs on your laptop. You need: the AWS CLI, Docker, uv, Node.js 22 and git.

### macOS

Install Homebrew from <https://brew.sh> if you don't have it, then:

```bash
brew install awscli uv node@22 git gh
```

Install **Docker Desktop** from <https://www.docker.com/products/docker-desktop/> and
start it (the whale icon in the menu bar must say it's running).

On an Apple-silicon Mac (M1–M4) the solver image is built for Intel (`amd64`), which
Docker emulates. It works; the first build is just slower (5–10 min).

### Windows

Use WSL (Ubuntu): in PowerShell as administrator run `wsl --install`, reboot, open
**Ubuntu**, and do everything below inside it. Install Docker Desktop for Windows and
turn on **Settings → Resources → WSL integration** for Ubuntu. In Ubuntu, install the
AWS CLI v2, uv, Node.js 22, git and gh from their official install instructions.

### Check

```bash
aws --version && docker info --format '{{.ServerVersion}}' && uv --version && node --version && gh --version
```

Every command should print a version. `node` must be `v22.x` or newer.

---

## Part C: sign the terminal in (~5 min)

```bash
aws configure sso
```

Answer:

| Prompt | Answer |
|---|---|
| SSO session name | `gym` |
| SSO start URL | the access portal URL from step A5 |
| SSO region | `eu-central-1` |
| SSO registration scopes | press Enter |

A browser window opens: sign in and **Allow**. Back in the terminal, pick your account
and the `AdministratorAccess` role, then:

| Prompt | Answer |
|---|---|
| Default client Region | `eu-central-1` |
| CLI default output format | `json` |
| Profile name | `gym` |

Tell the tools to use that profile and check it works:

```bash
export AWS_PROFILE=gym
```

```bash
aws sts get-caller-identity
```

It prints your 12-digit **Account** number; note it. The sign-in lasts 8 hours; when it
expires run `aws sso login` (and `export AWS_PROFILE=gym` in every new terminal window).

---

## Part D: deploy (~20–30 min, mostly waiting)

### 1. Get the code

```bash
gh auth login
```

```bash
gh repo clone stavsam13/gym-staff-scheduler && cd gym-staff-scheduler
```

```bash
uv sync
```

### 2. Build the API bundle

```bash
make build-lambda
```

### 3. Bootstrap CDK (once per account and region)

CDK is the tool that turns `infra/` into AWS resources. Bootstrapping creates a small
helper stack (`CDKToolkit`) it uses to upload code. Replace `123456789012` with your
account number:

```bash
cd infra && npx -y aws-cdk@2 bootstrap aws://123456789012/eu-central-1
```

### 4. Deploy

Replace the e-mail with yours (it receives alarm e-mails):

```bash
npx -y aws-cdk@2 deploy --all -c alarmEmail=you@example.com
```

- It lists security changes (roles, permissions) and asks **Do you wish to deploy these
  changes (y/n)?** Answer `y`. It may ask once per stack.
- The first run builds the solver image in Docker; that is the slow part.
- At the end each stack prints **Outputs**. Copy them somewhere; you need
  `TableName`, `UserPoolId`, `UserPoolClientId` and `ApiUrl`.
- AWS sends an e-mail "AWS Notification - Subscription Confirmation": click **Confirm
  subscription** so alarms can reach you.

If it fails, copy the red error lines (no secrets in them) and send them to Claude.

### 5. Seed the defaults

```bash
cd .. && uv run python -m scheduler_backend.seed --table <TableName>
```

---

## Part E: try it (~10 min)

### 1. Create the user

For this test, create a user for **yourself** (the manager gets their own later):

```bash
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username you@example.com --user-attributes Name=email,Value=you@example.com Name=email_verified,Value=true --desired-delivery-mediums EMAIL
```

You get an e-mail with a temporary password.

### 2. Turn on the authenticator code

```bash
uv run python scripts/api_demo.py setup-totp --client-id <UserPoolClientId> --username you@example.com
```

It asks for the temporary password, then for a new one (14+ characters). It prints a
secret: add it to your authenticator app with **manual entry**, then type the 6-digit
code it shows.

### 3. Run the demo

```bash
uv run python scripts/api_demo.py --api <ApiUrl> --client-id <UserPoolClientId> --username you@example.com
```

It signs in (password + code), adds 15 fake trainers, records a sick day, generates
February 2027, runs "who can cover?", publishes week 1 and downloads the CSV. Expect
something like `Plan v1: … shifts, optimal` and `Hard-rule violations: 0`.

Send Claude the printed output; it contains only fake names.

---

## Part F: tear down

```bash
cd infra && npx -y aws-cdk@2 destroy --all
```

Answer `y`. This deletes the five `GymScheduler-dev-*` stacks with their data and the
test user. The `CDKToolkit` helper stack stays (it costs cents); keep it, you'll deploy
again in Phase 3.

Next day: **Billing and Cost Management → Bills** should show only cents.

---

## Glossary

| Word | Meaning |
|---|---|
| Root user | The account's master login (the sign-up e-mail). Locked away after Part A. |
| IAM Identity Center / SSO | Where your everyday user lives; the terminal signs in through it via the browser. |
| Region | Which AWS data centre. Ours is Frankfurt, `eu-central-1`. |
| CloudFormation stack | A group of AWS resources created and deleted together. CDK makes them. |
| CDK | The tool that turns the Python in `infra/` into stacks. |
| Lambda | Code that runs on demand; you pay per run. The API and the solver are Lambdas. |
| DynamoDB | The database. |
| Cognito | The login service (passwords, authenticator codes, passkeys). |
| SQS | A queue: the API drops "generate this month" jobs there; the solver picks them up. |
| ECR | Where the solver's Docker image is stored. |
