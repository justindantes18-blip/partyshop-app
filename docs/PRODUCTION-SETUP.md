# PartyShop production configuration and verifier VPS setup

Prepared 2026-11-08. These are operator instructions; nothing has been deployed.
Replace every example domain and placeholder before use. Keep the current MySQL,
PayMongo, AI, storage and booking configuration. Do not copy your `.env` or the
existing `face-verifier.zip`: that archive contains a Windows venv and private
test-image entries.

## Managed Node hosting

Hostinger documents Node 24 support and uses `package.json` engines for runtime
detection: [Hostinger runtime selection](https://www.hostinger.com/support/how-to-select-the-node-js-version-for-your-application/).
The engines range is `>=24.22.1 <25`; local validation uses Node 24.22.2 and npm
11.19.1. Select Node 24 in hPanel and verify the actual patch is at least 24.22.1;
the hosted patch need not equal the local patch. The minimum follows Hostinger's
[Node security update](https://www.hostinger.com/support/node-js-24-22-1-security-update-on-hostinger-hosting/).

Install from the lockfile with `npm ci --omit=dev`, and start with `npm start`.
Do not use `npm audit fix --force`. The Nodemailer 10.3.1 pin and the
express-mysql-session -> MySQL2 3.24.6 override are unchanged. The root MySQL2
range remains `^3.20.0`; the lockfile resolves 3.24.6 for both pools.

Set the variables in [production.env.example](production.env.example) through
hPanel's server environment settings. Never put secrets in public JS, email
templates, URLs, source control, a Site, or a client-side build variable.

| Variable | Meaning |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_BASE_URL` | Exact public HTTPS origin, e.g. `https://shop.example.com`; no path, query or fragment. `BASE_URL` remains a legacy fallback, but production never falls back to localhost. |
| `PASSKEY_ORIGIN` | Exact HTTPS origin used by customers, including a non-default port if any. No wildcard. |
| `PASSKEY_RP_ID` | Website hostname only, normally the same host as the origin. A deliberate parent-domain RP is supported. Keep stable: existing passkeys are scoped to their original RP. |
| `PASSKEY_RP_NAME` | Optional; defaults to `YUS Party Favors`. |
| `FACE_VERIFIER_URL` | Full HTTPS endpoint, e.g. `https://verifier.example.com/verify`. |
| `FACE_VERIFIER_SECRET` | Same random 64-character hexadecimal secret on Node and VPS. Generate 32 cryptographic random bytes. Required locally too. |
| `SESSION_SECRET` | Existing strong session secret; use a separate random secret from the verifier. Rotation invalidates existing session signatures and pending OTP HMACs. |
| `EMAIL_USER`, `EMAIL_PASS` | Existing Gmail sender and app password. Gmail SMTP transport is retained. Verify outbound SMTP access and sender authentication in staging. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Existing configured database. Pool limits, UTC handling and `user_sessions` schema are retained. |
| `PORT` | Hosting-assigned listener port, or local default 5000. |

Local development: use a separately generated verifier secret in the Node
environment and Python process. Omitting `FACE_VERIFIER_URL` defaults to
`http://127.0.0.1:5001/verify` outside production. `APP_BASE_URL` defaults to
`http://localhost:5000` outside production. Existing `PASSKEY_LOCAL_*` and
`PASSKEY_NGROK_*` explicit origin settings remain supported only outside
production. Remote verifier HTTP is rejected in every environment. Never set
`NODE_TLS_REJECT_UNAUTHORIZED=0` or use `curl -k`.

Production startup validates auth configuration and waits for the database probe
and session-table initialization before listening. Initialization failures log
only a safe code and terminate startup. Existing schema setup logic is retained;
check all its startup diagnostics as well. The startup probe rejects an unexpected
session timezone and discards that connection. Secure session cookies still rely on the existing production
`trust proxy = 1`: verify Hostinger has exactly the expected trusted proxy path
and does not expose a direct untrusted route to the Node listener.

For identity uploads, confirm that Hostinger's front proxy/WAF does not record
request bodies or spool them to persistent storage. The Node application uses
memory uploads, but this repository cannot control Hostinger's upstream layer.
Disable body/header capture for auth routes in any APM/error instrumentation.
Redact reset-password query strings from hosting access logs; tokens are never
logged by the modified application code. This hosting verification is a release
gate, not an assumption.

## Prepare a safe verifier bundle locally

Run from the repository root in PowerShell (the output must not already exist):

```powershell
& .\face-verifier\venv\Scripts\python.exe -B .\scripts\package-face-verifier.py "$env:TEMP\partyshop-face-verifier-vps.zip"
```

The packager includes exactly two existing ONNX models, Python source/tests,
requirements and deployment examples. It does not recurse into images, venv,
uploads, `.env`, archives or database directories. It verifies the ZIP's member
list and CRCs. The generated tests contain synthetic images only. Review model
licenses and integrity before deploying; model binaries and thresholds were not
changed. Transfer only this new ZIP by SFTP/SCP to a dedicated Ubuntu 24.04 VPS.
Do not upload the whole workspace or any old ad-hoc ZIP.

## Ubuntu 24.04 VPS setup

Use a dedicated verifier VPS with sufficient memory (start with at least 2 GB,
then measure peak memory/latency). Point a hostname you control at it. A public IP
is not authentication. Only Nginx should listen publicly; Gunicorn stays on
127.0.0.1. The bearer secret is validated with constant-time comparison before
Flask parses images; anonymous `/verify` calls fail. `/health` is internal only.
Browser Origin/Sec-Fetch headers are also rejected, but are not the authentication
mechanism. If Hostinger confirms stable outbound CIDRs, add an Nginx allowlist as
an additional control. Do not invent an egress IP or trust forwarded IP headers.

On a **new dedicated VPS**, after uploading the safe ZIP to your login home:

```bash
sudo apt update
sudo apt install -y python3 python3-venv nginx certbot unzip openssl
sudo adduser --system --group --no-create-home partyshop-verifier
sudo install -d -m 0755 /opt/partyshop-face-verifier /var/www/letsencrypt
sudo unzip "$HOME/partyshop-face-verifier-vps.zip" -d /opt/partyshop-face-verifier
sudo chown -R root:root /opt/partyshop-face-verifier
sudo find /opt/partyshop-face-verifier -type d -exec chmod 0755 {} +
sudo find /opt/partyshop-face-verifier -type f -exec chmod 0644 {} +
sudo python3 -m venv /opt/partyshop-face-verifier/.venv
sudo /opt/partyshop-face-verifier/.venv/bin/python -m pip install -r /opt/partyshop-face-verifier/requirements.txt
sudo /opt/partyshop-face-verifier/.venv/bin/python -m pip check
cd /opt/partyshop-face-verifier
sudo -u partyshop-verifier .venv/bin/python -B -m unittest discover -s . -p 'test_*.py'
```

The headless OpenCV pin matches the tested local OpenCV version. Linux wheels,
Gunicorn and systemd must be validated on the VPS; Windows tests cannot prove
their production behavior. [OpenCV wheel](https://pypi.org/project/opencv-python-headless/5.0.0.93/),
[Gunicorn package](https://pypi.org/project/gunicorn/26.2.0/),
[Flask production deployment](https://flask.palletsprojects.com/en/stable/deploying/gunicorn/).

Generate the secret directly into a root-readable file without putting it in
command history or terminal output:

```bash
sudo sh -c 'umask 077; printf "FACE_VERIFIER_SECRET=%s\n" "$(openssl rand -hex 32)" > /etc/partyshop-face-verifier.env'
sudo chmod 0600 /etc/partyshop-face-verifier.env
sudo install -m 0644 deploy/partyshop-face-verifier.service /etc/systemd/system/partyshop-face-verifier.service
sudo install -m 0644 deploy/partyshop-face-verifier.tmpfiles.conf /etc/tmpfiles.d/partyshop-face-verifier.conf
sudo systemd-tmpfiles --create /etc/tmpfiles.d/partyshop-face-verifier.conf
sudo systemd-analyze verify /etc/systemd/system/partyshop-face-verifier.service
sudo systemctl daemon-reload
sudo systemctl enable --now partyshop-face-verifier
sudo systemctl status partyshop-face-verifier --no-pager
```

Using a trusted private administrative channel, copy the **value only** from that
root-readable file to `FACE_VERIFIER_SECRET` in hPanel. Do not paste it into chat,
logs or a URL. Restart Node after changing its environment. To rotate, replace
both values and restart both processes together; a mismatch safely blocks new
identity verification until corrected. Existing accounts still sign in.

Because identity images must not persist, disable swap on this **dedicated** VPS
and remove/comment swap entries in `/etc/fstab` so they remain disabled after
reboot. Do not run this on an unrelated shared machine without reviewing memory
needs. The service disables core dumps; do not enable crash/RAM capture tools.

```bash
sudo swapoff -a
sudoedit /etc/fstab
swapon --show
```

`swapon --show` must be empty after setup and after reboot. The Nginx fallback
request buffer directory is in `/dev/shm` (RAM), and Gunicorn uploads stay in
memory. Nginx streams request bodies with HTTP/1.1 and disables response buffering,
cache, access logs and automatic upstream retries. See
[Nginx request buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_request_buffering).
Do not add another CDN/proxy that persists bodies in front of this verifier.

Bootstrap HTTPS with an HTTP-only ACME location. Replace the hostname below
first; use your real contact email when Certbot prompts. Ensure external TCP 80
and 443 are permitted in your VPS firewall, keep your configured SSH access,
and **do not open port 5001**.

```bash
sudo tee /etc/nginx/sites-available/partyshop-face-verifier >/dev/null <<'NGINX'
server {
    listen 80;
    server_name verifier.example.com;
    access_log off;
    error_log /dev/null crit;
    location ^~ /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
    location / { return 404; }
}
NGINX
sudo ln -s /etc/nginx/sites-available/partyshop-face-verifier /etc/nginx/sites-enabled/partyshop-face-verifier
sudo nginx -t
sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/letsencrypt -d verifier.example.com
sudo install -m 0644 deploy/nginx.conf /etc/nginx/sites-available/partyshop-face-verifier
sudoedit /etc/nginx/sites-available/partyshop-face-verifier
sudo nginx -t
sudo systemctl reload nginx
sudo install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-partyshop-nginx >/dev/null <<'SH'
#!/bin/sh
nginx -t && systemctl reload nginx
SH
sudo chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/reload-partyshop-nginx
sudo certbot renew --dry-run
```

In `sudoedit`, replace **all** occurrences of `verifier.example.com`, including
certificate paths. Leave Authorization forwarding intact. Do not add the secret
to the Nginx configuration; it is checked by Python. Nginx error logging is
disabled for this endpoint to avoid request metadata capture; monitor service
startup status and aggregate health without collecting bodies/headers.

## Required staging checks

1. From outside the VPS, POST an empty request to the HTTPS verifier without
   Authorization and with an incorrect secret: both must fail (403). Valid secret
   with missing images must return 400, not a match. Do not use real ID photos for
   connectivity tests. External port 5001 and external `/health` must be blocked.
2. Use a generated blank PNG to test Node -> HTTPS Nginx -> Gunicorn -> model;
   expect `FACE_NOT_DETECTED`. Never bypass certificate checks. Validate TLS trust,
   renewal and the 20-second Node timeout under realistic upload/inference load.
3. Stop the verifier in staging: signup must fail with the existing safe 503 and
   create no account. Restore it and confirm retry works. Test wrong secret and
   expired certificate similarly. Threshold stays cosine 0.363, YuNet 0.60.
4. Test real Gmail desktop/mobile rendering and delivery with controlled test
   addresses. Preview files: [signup](email-previews/signup.html) and
   [reset](email-previews/password-reset.html). Previews use fake values only.
   Confirm selectable OTP, fallback URL wrapping, reset one-time use and expired
   link/code behavior. MIME generation is tested, but it is not Gmail rendering.
5. Test WebAuthn registration/login on the exact production-like HTTPS domain and
   verify unknown Origin requests are rejected. Local/ngrok credentials do not
   migrate to a different RP ID.
6. Run MySQL integration tests only against an isolated disposable schema with
   the required migrations and least-privilege test credentials. These existing
   tests insert/update/delete fixtures. **Never point `npm test` at production.**
   Test actual SMTP, PayMongo staging and secure session cookies separately.
7. Verify application and infrastructure never persist identity images, log
   Authorization/OTP/reset tokens, or capture upload bodies. Face comparison only
   compares photos: it does not establish government-ID authenticity or liveness.

Until these hosting, infrastructure, mail-client and database checks pass, this
application must not be described as fully production-ready.
