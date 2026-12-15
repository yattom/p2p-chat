# p2p-chat（Python）

P2P Chat のルームに、Python のプロセスから1人のメンバーとして参加するための `asyncio` のライブラリ。
使い方は [docs/python-api.md](../docs/python-api.md)。

```sh
uv sync
uv run pytest   # ブラウザ版の処理との相互運用も確かめるので、Node と、リポジトリ直下での pnpm install が必要
```
