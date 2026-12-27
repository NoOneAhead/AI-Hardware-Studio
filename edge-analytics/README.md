# Edge Analytics Collector (Cloudflare Worker + D1)

GitHub Pages (`https://nooneahead.github.io/AI-Hardware-Studio/`) is static hosting and cannot record visitor IP addresses on its own. Deploying this lightweight **Cloudflare Worker + D1** collector (free tier: **100,000 requests/day + 5 GB SQLite D1**) gives your public GitHub Pages deployment full real-time visitor telemetry:

- Exact UTC timestamp, real visitor IP (`CF-Connecting-IP`) + masked IP (`203.0.113.*`), country & city (`request.cf`), device type, page views, clicks, and feature usage.
- Admin-only read/export APIs protected by `X-Analytics-Admin-Key`.

## 3-Minute Free Deployment

```bash
cd edge-analytics

# 1. Login to Cloudflare (free account)
npx wrangler login

# 2. Create a free D1 SQLite database & paste its database_id into wrangler.toml
npx wrangler d1 create studio_analytics

# 3. Initialize table schema
npx wrangler d1 execute studio_analytics --remote --file=./schema.sql

# 4. Set your private Admin token (used inside the Studio Analytics Dashboard)
npx wrangler secret put ADMIN_TOKEN

# 5. Deploy!
npx wrangler deploy
```

## Connect to GitHub Pages

1. Copy your deployed Worker URL (e.g. `https://ai-hardware-studio-analytics.<your-subdomain>.workers.dev`).
2. In your GitHub repo (`NoOneAhead/AI-Hardware-Studio`) → **Settings → Secrets and variables → Actions → Variables**, add:
   - `VITE_ANALYTICS_ENDPOINT` = `https://ai-hardware-studio-analytics.<your-subdomain>.workers.dev`
3. Re-run the **Deploy AI-Hardware-Studio to GitHub Pages** workflow. Every public visitor's clicks, timestamps, IPs, and regions will immediately stream into D1.
4. Open the Studio's **数据统计后台** tab and enter your Worker URL + `ADMIN_TOKEN` to inspect real-time metrics, toggle raw/masked IP, and export CSV reports!
