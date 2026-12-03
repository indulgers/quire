# Playbook: Google Cloud (Always Free `e2-micro` + GCS + Caddy Auto-HTTPS)

Use this playbook when deploying Quire onto Google Cloud Platform with minimal or $0 ongoing cost.

## Prerequisites
- `gcloud` CLI installed (`brew install --cask gcloud-cli` on macOS, or official Linux installer).
- Authenticated user via browser (`gcloud auth login --brief --project=<PROJECT_ID>`). Never ask for passwords in chat.
- Target GCP project with billing enabled (and remind the user to enable MFA and set a Billing Budget Alert).

## Always Free Parameter Checklist (Strict)
To stay inside GCP Always Free compute & storage rules:
- **Region / Zone**: `us-west1` (`us-west1-b`), `us-central1`, or `us-east1` ONLY (`us-west1` has lowest latency to Asia-Pacific).
- **Machine Type**: `e2-micro`
- **Boot Disk**: `30GB` + `pd-standard` (NEVER `pd-balanced` or `pd-ssd`)
- **Network Tier**: `STANDARD` (NEVER `PREMIUM`)
- **GCS Bucket (optional 5 GB free)**: Regional `STANDARD` in the same region (`us-west1`), with `--uniform-bucket-level-access` and `--public-access-prevention`.
  - If the user prefers more than 5 GB or >5,000 writes/month without paying, use `QUIRE_STORAGE_DRIVER=local` on the 30 GB boot disk instead of GCS.

## Step 1: Enable APIs & Provision Resources

```bash
PROJECT="<PROJECT_ID>"
ZONE="us-west1-b"
REGION="us-west1"
VM="quire-vm"
BUCKET="quire-blobs-${PROJECT}"
SA_NAME="quire-storage"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT"
gcloud services enable compute.googleapis.com storage.googleapis.com iam.googleapis.com --project="$PROJECT"

# Firewall for HTTP/HTTPS
gcloud compute firewall-rules describe quire-allow-web --project="$PROJECT" >/dev/null 2>&1 || \
gcloud compute firewall-rules create quire-allow-web \
  --project="$PROJECT" --direction=INGRESS --priority=1000 --network=default \
  --action=ALLOW --rules=tcp:80,tcp:443 --source-ranges=0.0.0.0/0 --target-tags=quire-http

# VM
gcloud compute instances describe "$VM" --zone="$ZONE" --project="$PROJECT" >/dev/null 2>&1 || \
gcloud compute instances create "$VM" \
  --project="$PROJECT" --zone="$ZONE" \
  --machine-type=e2-micro \
  --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --network-interface=network-tier=STANDARD,subnet=default \
  --tags=quire-http

# GCS Bucket + Least-Privilege Service Account + S3 HMAC Key
gcloud storage buckets describe "gs://${BUCKET}" --project="$PROJECT" >/dev/null 2>&1 || \
gcloud storage buckets create "gs://${BUCKET}" \
  --project="$PROJECT" --location="$REGION" --default-storage-class=STANDARD \
  --uniform-bucket-level-access --public-access-prevention

gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1 || \
gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Quire GCS Storage"

gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/storage.objectAdmin" --project="$PROJECT"

umask 077
gcloud storage hmac create "$SA_EMAIL" --project="$PROJECT" --format=json > /tmp/quire-gcp-hmac.json

IP=$(gcloud compute instances describe "$VM" --zone="$ZONE" --project="$PROJECT" --format='get(networkInterfaces[0].accessConfigs[0].natIP)')
DOMAIN="${IP//./-}.sslip.io"  # Or use the user's custom domain if provided
```

## Step 2: Generate `.env`, `docker-compose.yml`, and `Caddyfile`

Key GCS S3-compatible settings (Quire's `S3BlobStorage` already sets `requestChecksumCalculation: 'WHEN_REQUIRED'` for GCS compatibility):
```dotenv
QUIRE_HOST=0.0.0.0
QUIRE_PORT=8787
QUIRE_DATA_DIR=/data
QUIRE_PUBLIC_URL=https://<DOMAIN>
QUIRE_ALLOW_PUBLIC_WORKSPACES=false
QUIRE_MAX_BLOB_BYTES=26214400
QUIRE_ACCESS_KEY=<generated qr_...>
QUIRE_STORAGE_DRIVER=s3
QUIRE_S3_ENDPOINT=https://storage.googleapis.com
QUIRE_S3_REGION=us-west1
QUIRE_S3_BUCKET=<BUCKET>
QUIRE_S3_FORCE_PATH_STYLE=true
QUIRE_S3_ACCESS_KEY_ID=<hmac.metadata.accessId>
QUIRE_S3_SECRET_ACCESS_KEY=<hmac.secret>
```

Compose file (uses prebuilt GHCR image + Caddy auto-HTTPS):
```yaml
services:
  quire:
    image: ghcr.io/indulgers/quire:v0.2.0
    restart: unless-stopped
    env_file:
      - .env
    volumes:
      - ./data:/data
    expose:
      - "8787"

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    depends_on:
      - quire
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  caddy_data:
  caddy_config:
```

`Caddyfile`:
```caddy
<DOMAIN> {
    reverse_proxy quire:8787
}
```

## Step 3: Transfer & Start on VM (with 1 GB Swap Guard)

1. Copy `.env`, `docker-compose.yml`, and `Caddyfile` with `gcloud compute scp` to `/tmp/`.
2. **Immediately delete** local `/tmp/quire-gcp-hmac.json` and `/tmp/quire-vm.env` (save only `URL` + `ACCESS_KEY` in `~/.config/quire/gcp-instance.txt` with `chmod 600`).
3. Over `gcloud compute ssh`:
   - Create a 1 GB `/swapfile` (prevents OOM on 1 GB `e2-micro`).
   - Install `docker.io` and `docker-compose-v2`.
   - Move configs into `/opt/quire/`, `chown -R 1000:1000 /opt/quire/data`, `chmod 600 /opt/quire/.env`.
   - Run `sudo docker compose pull && sudo docker compose up -d`.
4. Run `scripts/verify-deployment.mjs`, then delete the temporary smoke blob from `gs://${BUCKET}` with `gcloud storage rm`.

## Known Gotchas
- `gcloud compute instances create` uses an ephemeral external IP by default. If the VM is stopped and restarted later, the IP (and `sslip.io` domain) can change unless a static IP or custom domain is attached. Stopping is normally unnecessary since `e2-micro` runs 24/7 in Always Free.
- Standard external IPv4 carries a small monthly GCP charge (~$3.6/mo) and egress to mainland China is billed separately; disclose this clearly.
