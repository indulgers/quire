# Quire 折页本

[English](README.md)

在手机上收下一张图，回到电脑后直接复制。Quire 把文字、链接、交互网页和文件整理成卡片。打开就能写。内容先存在当前设备的 IndexedDB 里，配对后，两台在线设备通过 WebSocket 同步改动。

## 界面预览

![已配对工作区的浅色桌面界面](docs/screenshots/desktop-light.png)

[深色桌面](docs/screenshots/desktop-dark.png) · [手机手记](docs/screenshots/mobile-light.png) · [配对和设备列表](docs/screenshots/pair-modal.png)

点文件卡的「预览」，可以读 Word（.docx、.doc、RTF）、按工作表查看 .xlsx 等表格，或逐页读 .pptx 的文字。PDF、ZIP 文件清单、图片、音视频和代码也能预览。表格最多显示 500 行、50 列。要看完整排版，或遇到其他格式，点「用系统应用打开」。手机上点「分享」可把笔记、链接和文件发给其他应用。浏览器不支持文件分享时会下载原件。

## 选择使用方式

| 我想怎么用 | 从哪里开始 |
| --- | --- |
| 让你的 AI Agent 自动部署打通 | 把 [skills/quire-deploy](skills/quire-deploy/SKILL.md) 或 [一键部署提示词](docs/AGENT-DEPLOY-PROMPTS.md) 发给 Claude Code / Codex / Cursor / Antigravity，自动在 Cloudflare、Google Cloud、阿里云、腾讯云或任意 Linux VPS 上线并跑通实测。 |
| 只在这台设备上用 | 打开有人分享给你的 Quire 网页，写下第一条手记，按 Enter。可以安装为 PWA，无需账户或同步服务。 |
| 手机和电脑同步，没有 VPS | 点击 [**Deploy to Cloudflare**](https://deploy.workers.cloudflare.com/?url=https://github.com/indulgers/quire) 一键部署到自己的 Cloudflare 账号（或见 [GitHub 发布页](https://github.com/indulgers/quire/releases/latest)）。 |
| 自己有 VPS 或 NAS | 在源码目录执行 `docker compose up -d`。默认使用本地磁盘，附件也可放在阿里云 OSS、腾讯 COS 或 R2。 |

## 本地使用和安装

网页右上角显示「本地模式」就可以开始了。通过 HTTPS 或 localhost 打开网页，在支持安装的浏览器菜单中选择「安装」或「添加到主屏幕」。首次加载完成后，断网也能用。同一个地址、同一个浏览器配置会打开同一本手记，清除该站点数据会移除本地内容。

手头没有实例地址时，可以下载发布包里的 `Quire-web.zip`，解压后在该目录执行 `python3 -m http.server 8080 --bind 127.0.0.1`，打开[本地网页](http://localhost:8080)。这一步只提供静态文件。也可以把解压后的内容放到 HTTPS 网站的根目录。

## 免费个人云

1. 启用 Cloudflare 账号的 R2 服务。打开 Quire 发布说明里的 **Deploy to Cloudflare**，连接 GitHub 或 GitLab，选择仓库和 Worker 名称。
2. 使用仓库根目录。构建命令填 `pnpm build`，部署命令填 `pnpm run deploy`。保留 `DB`、`BLOBS`、`HUB` 三个绑定。D1 存卡片，R2 存附件，Durable Object 给同一工作区的在线设备推送更新。
3. 部署结束后，在 Worker 的 **Settings → Variables and Secrets** 添加类型为 Secret 的 `QUIRE_ACCESS_KEY`，保存并部署。把这串自己选的随机密钥留给第一台设备。
4. 打开部署结果里的 HTTPS 地址，点「本地模式」，输入 Access Key，选择「初始化私有工作区」。出现 Live 后就可以配对。

R2 标准存储每月免费额度为 **10 GB-month**。请求次数、D1、Workers 和 Durable Objects 各自计量，超过免费额度时按账号套餐处理。[Cloudflare 部署按钮](https://developers.cloudflare.com/workers/platform/deploy-buttons/) · [R2 价格](https://developers.cloudflare.com/r2/pricing/)

从公开的 fork 部署时，也可以在已克隆的源码目录运行这两行，打开输出的专属部署链接。

```sh
repo=$(git remote get-url origin | sed -E 's|^git@([^:]+):|https://\1/|; s|\.git$||')
printf 'https://deploy.workers.cloudflare.com/?url=%s\n' "$repo"
```

如果习惯命令行，从仓库根目录使用 Node 24.12 以上的 24.x 版本。以下命令为新账号创建资源。已有资源时跳过对应的创建命令，资源名不同时修改根目录的 `wrangler.toml`。Wrangler 会按数据库名称查找 D1，也可以把创建时返回的 `database_id` 写入 `[[d1_databases]]`。最后一行会提示输入密钥。

```sh
npm install --global pnpm@12.15.0
pnpm install --frozen-lockfile
pnpm build
cf() { pnpm --filter @quire/server-cloudflare exec wrangler "$@" --config ../../wrangler.toml; }
cf login
cf d1 create quire --no-update-config
cf r2 bucket create quire-blobs --no-update-config
pnpm run deploy
cf secret put QUIRE_ACCESS_KEY
```

## 十秒看懂设备配对

准备好服务器后，在第一台设备点右上角的 Live，打开「配对新设备」。第二台用相机扫码，或在 Quire 填入同一个 HTTPS 服务器地址和六位配对码，点「加入工作区」。聊天软件里也可以发送网页链接，已安装的客户端可以打开 `quire://connect?…` 链接。码只用一次，五分钟过期。两端都显示「Live · 2 台设备」时，在任一端写一条短句，另一端会出现同一张卡片。

每台设备都有自己的令牌，可以在设备列表中单独撤销。整个过程无需 Google Cloud OAuth、SHA-1 指纹或 JSON 密钥文件。

## 在各个平台安装 Quire

在 GitHub Releases 选择与你的设备相符的文件，校验值见同页的 `SHA256SUMS.txt`。[下载发布包](https://github.com/indulgers/quire/releases/latest)

- **Mac**。打开 `Quire-macOS.dmg`，把 Quire 拖到「应用程序」。Intel 和 Apple 芯片使用同一个包。按 **Control + Option + V** 或点菜单栏图标显示、隐藏面板，右键菜单可以搜索和退出。点别处会收起面板，配对、选文件或全屏预览时会保持打开。社区构建使用临时签名，未经 Apple 公证。
- **Windows x64**。运行 `Quire-Windows-x64-setup.exe`（NSIS），或安装 `Quire-Windows-x64.msi`。按 **Ctrl + Alt + V** 显示或收起面板。系统托盘菜单里可以搜索、退出，点 `quire://connect` 配对链接会唤起已有窗口。
- **Linux x64**。安装 `Quire-Linux-x64.deb`，或执行 `chmod +x Quire-Linux-x64.AppImage` 后运行 AppImage。可从托盘菜单打开面板、搜索或退出。支持全局快捷键的桌面可按 **Ctrl + Alt + V**。托盘与快捷键的可用性取决于桌面环境及会话类型。AppImage 首次启动时会注册 `quire://` 配对链接。
- **Android**。安装 `Quire-Android.apk`。在相册、浏览器或文件管理器中选择「分享 → Quire」，看到「已存入 Quire」后回到原应用。提示表示内容已存入手机。Quire 正在运行时会尝试立即导入，冷启动时在下次打开后导入并同步。若发布说明标记为临时测试密钥，跨版本重装前请先同步本地手记。

### iPhone

**免侧载，用 Safari 和快捷指令。** 在 Safari 打开自己的 Quire HTTPS 地址，点「分享 → 添加到主屏幕」。从主屏幕图标打开 Quire 并完成配对。要从其他应用的分享菜单里存东西，可以建一条「存到 Quire」快捷指令。

1. 在 Quire 点「Live → 配对新设备 → iPhone 快捷指令 / API 入库」。生成专用令牌，复制接口地址和带 `Bearer ` 前缀的令牌。
2. 新建快捷指令「存到 Quire」，开启「在共享表单中显示」，接收文本、URL、图像和文件。
3. 添加「获取 URL 内容」，填入接口地址，方法选 POST。请求头名称填 `Authorization`，值粘贴刚复制的令牌，请求体选「表单」。
4. 存文字或网址时，添加文本字段 `text`。存图片或文件时，添加文件字段 `file`。字段值都选「快捷指令输入」。一条指令要兼顾两类输入，可用「如果」按类型选择请求。多选分享时用「重复每一项」逐个提交。

快捷指令需要连上服务器。收到 HTTP 201 时，卡片已经保存，在线设备会收到更新。专用令牌拥有工作区设备权限，可在设备列表撤销「iPhone 快捷指令」，手机和电脑仍能继续同步。

**安装原生应用。** 下载 `Quire-iOS-unsigned.ipa`，用自己的 Apple 账号通过 AltStore、SideStore 或 Sideloadly 签名安装。也可以从源码生成 iOS 工程，在 Xcode 里选自己的签名团队，直接运行到 iPhone 上。原生应用同样可以配合上述快捷指令从分享菜单入库。

### 从命令行入库

把 `QUIRE_URL` 设为服务器地址，`QUIRE_TOKEN` 填专用令牌，去掉开头的 `Bearer `。下面两条命令各建一张卡片。

```sh
curl -f "$QUIRE_URL/api/intake" -H "Authorization: Bearer $QUIRE_TOKEN" \
  -H 'Content-Type: application/json' -d '{"url":"https://example.org","title":"参考链接"}'
curl -f "$QUIRE_URL/api/intake" -H "Authorization: Bearer $QUIRE_TOKEN" -F 'file=@photo.jpg'
```

## VPS、NAS 和对象存储

在装有 Docker Compose 的主机上，从仓库根目录运行以下命令。第一次启动需要构建镜像。

```sh
docker compose up -d
docker compose logs quire
```

打开[本机 Quire](http://localhost:8787)，用首次启动日志中的密钥初始化。SQLite、默认附件目录和自动生成的密钥都在 Compose 命名卷里。要修改配置，运行 `cp .env.example .env`，编辑后再次执行 `docker compose up -d`。部署在不同设备间使用时，把 `QUIRE_PUBLIC_URL` 设成两台设备都能访问的 HTTPS 地址。

要把附件存入私有对象存储，在 `.env` 中复制公共配置，再选一组服务商参数。替换成自己的桶名、区域和密钥。切换存储驱动前要迁移原有附件，备份时同时保留 SQLite 卷和对应的桶。

```dotenv
QUIRE_STORAGE_DRIVER=s3
QUIRE_S3_ACCESS_KEY_ID=your-access-key-id
QUIRE_S3_SECRET_ACCESS_KEY=your-secret-key
```

**阿里云 OSS，以新加坡地域为例**

```dotenv
QUIRE_S3_ENDPOINT=https://s3.oss-ap-southeast-1.aliyuncs.com
QUIRE_S3_REGION=ap-southeast-1
QUIRE_S3_BUCKET=your-quire-bucket
QUIRE_S3_FORCE_PATH_STYLE=false
```

**腾讯 COS，以广州地域为例，桶名带 APPID**

```dotenv
QUIRE_S3_ENDPOINT=https://cos.ap-guangzhou.myqcloud.com
QUIRE_S3_REGION=ap-guangzhou
QUIRE_S3_BUCKET=your-quire-bucket-1250000000
QUIRE_S3_FORCE_PATH_STYLE=false
```

**Cloudflare R2**

```dotenv
QUIRE_S3_ENDPOINT=https://YOUR_ACCOUNT_ID.r2.cloudflarestorage.com
QUIRE_S3_REGION=auto
QUIRE_S3_BUCKET=quire-blobs
QUIRE_S3_FORCE_PATH_STYLE=true
```

[阿里云 OSS 的 S3 接口](https://www.alibabacloud.com/help/zh/oss/developer-reference/use-aws-sdks-to-access-oss) · [腾讯 COS 的 S3 接口](https://cloud.tencent.com/document/practice/436/37421) · [R2 的 S3 接口](https://developers.cloudflare.com/r2/api/s3/api/)

### 用 Caddy 开启 HTTPS

将域名的 DNS 指向主机，开放 80 和 443 端口。在运行 Caddy 的同一台主机上，将以下配置加入 Quire 的 `.env`，替换示例域名。

```dotenv
QUIRE_BIND_ADDRESS=127.0.0.1
QUIRE_PUBLIC_URL=https://quire.example.com
```

在主机的 Caddyfile 中加入下面的站点，然后执行 `docker compose up -d` 并重新加载 Caddy。它会申请并续期证书，也会代理 WebSocket。[Caddy 配置示例](Caddyfile.example) · [自动 HTTPS](https://caddyserver.com/docs/automatic-https)

```caddy
quire.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

[参与开发及本地测试](CONTRIBUTING.md) · [同步协议](docs/ARCHITECTURE.md) · [安全问题](SECURITY.md)
