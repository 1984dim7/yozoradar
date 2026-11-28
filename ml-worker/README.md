# Prestar Sky & Cloud ML Data Engine（サブ機 M1 MacBook Air 運用ガイド）

**65地点**（日本＋世界）を対象に、毎時以下の3系統を無料で自動ペア収集し、**「予報（Open-Meteo）と実際の空（宇宙からの衛星IR ＋ 地上空港METAR）のズレ」**を学習するスタンドアロンシステムです。

1. **天気予報**：Open-Meteo（現在・+3h・+6h・+12h・+24h の低/中/高層雲・湿度・気温）
2. **上からの実測**：NASA GIBS 静止気象衛星 Band-13 赤外線画像（ひまわり9号 / GOES-East / GOES-West、中心＋東西南北4方向）
3. **下からの実測**：NOAA METAR 航空実況（最寄り空港から見た実際の雲量 `CLR/FEW/SCT/BKN/OVC` と雲底高度）

データ形式は `data/YYYY-MM-DD.jsonl`（日次分割）で、GitHubプライベートリポジトリに毎日自動pushされます。

---

## 1. M1 Air に Antigravity / Claude は必要？ → 不要です

サブ機には **Node.js と Git（と `gh`）** だけ入っていればOKです。
メイン機（M5 MacBook Pro）と **SSH** で繋いでおけば、**M5 側の Antigravity / Claude から `ssh` 経由でいつでもサブ機を遠隔操作・確認・スクリプト修正**ができます。

### M1 Air 側の初期設定（1回だけ・5分）

1. **スリープ防止＆リモートログイン（SSH）をON**
   - 「システム設定 → 一般 → 共有 → **リモートログイン**」を ON
   - 「システム設定 → バッテリー → オプション → 電源アダプタ使用時にディスプレイがオフになっても自動スリープさせない」を ON
   - *(M5側のターミナルから1回だけ `ssh-copy-id <M1のユーザー名>@<M1のホスト名>.local` を実行すると、以降はパスワード無しでM5から遠隔制御できます)*
2. **この `ml-worker` フォルダを M1 Air にコピー**（例：`~/prestar-sky-data`）
3. **GitHubプライベートリポジトリを作って連携**（M1 Air上で実行）
   ```bash
   cd ~/prestar-sky-data
   git init -b main
   git add -A
   git commit -m "init: prestar 65-site sky data worker"
   gh auth login   # 未ログインの場合
   gh repo create prestar-sky-data --private --source=. --remote=origin --push
   ```
4. **初日に「過去5〜7日分」を一気にバックフィルして即学習！**
   ```bash
   # 過去5日 × 6時間おき × 65地点（約1,300件）を一括取得して即学習
   node backfill.mjs --days 5 --step-hours 6
   node train.mjs
   ```
5. **毎時収集＋毎日04:15の自動学習＆GitHub自動pushを登録**
   ```bash
   chmod +x *.sh
   ./install-launchd.sh
   ```

---

## 2. 運用・メンテ用コマンド（M5 から SSH 越しにも実行可能）

```bash
# 1) M1 Air へ接続（M5側から）
ssh <user>@<m1-hostname>.local

# 2) 収集件数と最新ログを見る
cd ~/prestar-sky-data
wc -l data/*.jsonl
tail -n 20 logs/collector.log

# 3) 今すぐ手動で学習＋GitHub pushする
./sync-git.sh

# 4) 自動実行を止めたいとき
./uninstall-launchd.sh
```

---

## 3. 何がどう賢くなるのか？（今後の展開）

1. **数日後〜1週間後**：`output/cloud_calibration.json` に「Open-Meteo の低/中/高層雲 × 地形（山岳/沿岸/都市）× 太陽高度」から実測雲量を補正する係数が自動で溜まります。これをそのまま Prestar 本体の `public/data/` に組み込めば \$0 で予報精度が上がります。
2. **本格ML（GCP クレジット \$100 の使いどころ）**：1〜数週間分の `data/*.jsonl` が溜まったら、メイン機や GCP Spot GPU で非線形モデル（Gradient Boosting / 軽量NN）を学習させ、推論だけブラウザに載せる形へそのままスケールできます。
