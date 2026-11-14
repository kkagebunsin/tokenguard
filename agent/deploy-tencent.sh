#!/bin/bash
# TokenGuard deploy on Tencent VPS (Ubuntu) — run as ubuntu user.
# Sets up: Node 24, TokenGuard service (systemd), nginx + HTTPS via nip.io + Let's Encrypt.
set -e
APP_DIR="$HOME/tokenguard"
DOMAIN="43-156-135-244.nip.io"

echo "== 1. Node 24 =="
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node --version

echo "== 2. App files =="
mkdir -p "$APP_DIR"
# (files are copied here by the deploy step — see README-DEPLOY.md)
cd "$APP_DIR"
npm ci --omit=dev 2>/dev/null || npm install --omit=dev

echo "== 3. systemd service =="
sudo tee /etc/systemd/system/tokenguard.service > /dev/null << 'UNIT_EOF'
[Unit]
Description=TokenGuard agent (Agent Games Wildcard)
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/tokenguard
Environment=PORT=3000
Environment=NODE_ENV=production
Environment=XINGCHI_API_KEY=
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT_EOF
sudo systemctl daemon-reload
sudo systemctl enable tokenguard
sudo systemctl restart tokenguard
sleep 2
curl -s http://127.0.0.1:3000/health || echo "WARN: health check failed"

echo "== 4. nginx + HTTPS =="
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo tee /etc/nginx/sites-available/tokenguard > /dev/null << NGINX_EOF
server {
    listen 80;
    server_name $DOMAIN;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGINX_EOF
sudo ln -sf /etc/nginx/sites-available/tokenguard /etc/nginx/sites-enabled/tokenguard
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email || echo "WARN: certbot failed — check DNS/firewall (port 80 must be open)"
echo "== DONE == check: https://$DOMAIN/health"
