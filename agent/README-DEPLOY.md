# Deploy TokenGuard ke VPS Tencent — langkah untuk Gisa

## Yang disiapkan Muse
- `deploy-tencent.sh` — script deploy (Node 24, service systemd, nginx + HTTPS)
- Kode TokenGuard (`server.js`, `checker.js`, `xingchi.js`, `package.json`)

## Langkah di terminal Tencent
1. Pindah file `tokenguard-deploy.zip` ke VPS (cara yang biasa kamu pakai),
   lalu di terminal Tencent:
   ```bash
   cd ~ && unzip -o tokenguard-deploy.zip -d tokenguard && cd tokenguard && bash deploy-tencent.sh
   ```
2. Tunggu sampai selesai. Di akhir script ada cek `https://43-156-135-244.nip.io/health`.
3. Kalau certbot gagal: pastikan port 80 VPS terbuka di firewall Tencent Cloud.
4. (Opsional) Supaya penjelasan AI dari Xingchi aktif, isi key-nya:
   ```bash
   sudo systemctl edit tokenguard
   # tambah di bawah [Service]:
   # Environment=XINGCHI_API_KEY=<key>
   sudo systemctl restart tokenguard
   ```
   Tanpa key, agent tetap jalan — penjelasan AI-nya saja yang "unavailable".
5. Kirim ke Muse hasil `curl https://43-156-135-244.nip.io/health` + `curl -s -X POST https://43-156-135-244.nip.io/check -H 'Content-Type: application/json' -d '{"chain":"bsc","address":"0x55d398326f99059fF775485246999027B3197955"}' | head -c 300`.

## Catatan
- Domain pakai nip.io (gratis, menunjuk ke IP VPS) — tidak butuh beli domain.
- Endpoint final: `https://43-156-135-244.nip.io` (port 443, path /health dan /check).
