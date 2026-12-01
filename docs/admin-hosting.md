# 所有者后台域名

Telegram 私聊菜单使用 `https://ytyan-admin.zchan.moe/`。Cloudflare 的代理 A 记录指向 Bot
所在主机，Caddy 按这个主机名单独终止源站 TLS，并将请求转给 `127.0.0.1:4020`。 此域名使用单主机名的
Cloudflare Origin CA 证书。站点配置位于
`/opt/services/caddy/config/Caddyfile.d/ytyan-admin.caddyfile`。

后端监听启动后，从 Bot 的所有者私聊打开菜单进行端到端验证。排查连通性时，可从源站执行
`curl -i http://127.0.0.1:4020/`，再从公网执行 `curl -i https://ytyan-admin.zchan.moe/`。
后端离线时，Caddy 返回 HTTP 503 和 `Bot admin temporarily unavailable`，响应禁止缓存。

2026-12-01 已通过 `cf` 创建并回读代理 DNS 记录，验证公网 HTTPS 能收到上述维护响应， 明文 HTTP
会重定向到同域名 HTTPS。操作时检查的仓库基线为 `9e007c125befd1710197515e539e8fbb1d00f49c`。
