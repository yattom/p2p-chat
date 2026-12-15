# P2P Chat

自分たちでサーバーを運用せずに使う、少人数向けの暗号化チャット。仕様は [docs/spec.md](docs/spec.md)。

```sh
pnpm install
pnpm dev      # 開発用サーバー
pnpm test     # テスト
pnpm build    # dist/ に静的ファイルを作る。どの静的ホスティングにも置ける
```

Python のプロセスから参加するためのライブラリが [python/](python/README.md) にある。使い方は [docs/python-api.md](docs/python-api.md)。
