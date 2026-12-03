# Playbook: Any Linux VPS / NAS (Aliyun ECS, Tencent Lighthouse, Hetzner, DigitalOcean, Vultr)

Use this playbook when the user already has any Linux server accessible over SSH (Ubuntu, Debian, Rocky, Alpine, or NAS with Docker Compose).

## Prerequisites
- SSH access (`ssh user@host`) using existing SSH keys (never ask for raw passwords in chat).
- Cloud provider security group / firewall allows inbound TCP `80` and `443` (note: Aliyun ECS and Tencent Cloud Lighthouse block `80`/`443` or require explicit security group rules; remind the user if curl times out).
- Domain choice:
  - Custom domain pointed via DNS `A` record to the server's public IPv4, OR
  - Zero-domain auto HTTPS using `<ip-with-dashes>.sslip.io` (e.g., `1-2-3-4.sslip.io`).
  - Note: For servers in mainland China, custom domains on port 80/443 require ICP filing (备案). If the user has no ICP-filed domain on a China mainland VPS, either bind an ICP-filed domain or deploy on an overseas region (Hong Kong / Singapore / Japan / US) or Cloudflare.

## Storage Choice
- **Default (`QUIRE_STORAGE_DRIVER=local`)**: Stores attachments in `/opt/quire/data/blobs` on the VPS disk. Simplest, zero external credentials, zero extra RAM. **Do NOT install MinIO on the same single VM.**
- **External Object Store (`QUIRE_STORAGE_DRIVER=s3`)**: Recommended when the VPS has a small disk or the user already has Aliyun OSS / Tencent COS / Cloudflare R2 / AWS S3 quota.

### Provider `.env` Blocks (`QUIRE_STORAGE_DRIVER=s3`)

Common keys:
```dotenv
QUIRE_STORAGE_DRIVER=s3
QUIRE_S3_ACCESS_KEY_ID=<access-key-id>
QUIRE_S3_SECRET_ACCESS_KEY=<secret-access-key>
```

**Aliyun OSS** (replace region, e.g., `cn-hangzhou`, `cn-shanghai`, `cn-hongkong`, `ap-southeast-1`; note the `s3.` prefix for AWS SDK v3 S3-compatible endpoint!):
```dotenv
QUIRE_S3_ENDPOINT=https://s3.oss-ap-southeast-1.aliyuncs.com
QUIRE_S3_REGION=ap-southeast-1
QUIRE_S3_BUCKET=<your-bucket-name>
QUIRE_S3_FORCE_PATH_STYLE=false
```
*(When the ECS VM is in the same Aliyun region as the OSS bucket, you can also use the internal endpoint `https://s3.oss-<region>-internal.aliyuncs.com` for $0 internal transfer!)*

**Tencent COS** (bucket name includes `-<APPID>`):
```dotenv
QUIRE_S3_ENDPOINT=https://cos.ap-guangzhou.myqcloud.com
QUIRE_S3_REGION=ap-guangzhou
QUIRE_S3_BUCKET=<your-bucket-1250000000>
QUIRE_S3_FORCE_PATH_STYLE=false
```

**Cloudflare R2**:
```dotenv
QUIRE_S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
QUIRE_S3_REGION=auto
QUIRE_S3_BUCKET=quire-blobs
QUIRE_S3_FORCE_PATH_STYLE=true
```

## Server Provisioning Steps

1. Generate `QUIRE_ACCESS_KEY` locally (`qr_` + 18 random bytes base64url), write `/tmp/quire-vm.env` (`chmod 600`), and persist only `URL` + `ACCESS_KEY` to `~/.config/quire/vps-instance.txt` (`chmod 600`).
2. Prepare `docker-compose.yml` (pulling prebuilt `ghcr.io/indulgers/quire:v0.2.0` + `caddy:2-alpine`) and `Caddyfile`:
   ```caddy
   <DOMAIN> {
       reverse_proxy quire:8787
   }
   ```
   *(If the VPS is in China mainland and pulling from `ghcr.io` is slow, check if the host has a Docker registry mirror, or build locally from a shallow git clone on >= 2 GB RAM machines.)*
3. Copy files via `scp`, immediately delete local `/tmp/quire-vm.env`.
4. Over SSH:
   - If RAM <= 1.5 GB and no swap exists, create a 1 GB `/swapfile`.
   - Install `docker.io` and `docker-compose-v2` if missing.
   - Move files into `/opt/quire/`, `chown -R 1000:1000 /opt/quire/data`, `chmod 600 /opt/quire/.env`.
   - Run `sudo docker compose pull && sudo docker compose up -d`.
5. Run `node skills/quire-deploy/scripts/verify-deployment.mjs --url "https://<DOMAIN>" --access-key-file "$HOME/.config/quire/vps-instance.txt"`.
