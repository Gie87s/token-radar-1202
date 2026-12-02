# Token Radar

Token Radar is a tool for ranking pre-token protocol launches based on their implied value, calculated against live market benchmarks.

## Setup & Build

Requires Node.js 22+.

```bash
# Build/Run
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node --experimental-strip-types main.ts --input /input/snapshot.json
```

## Dashboard

The output includes a static dashboard in `out/dashboard/index.html`. Open this file in your browser to view the ranked radar, live token benchmarks, and farm plans for each protocol.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
