import type { TripRoute } from "@/lib/api";

/** The sample trip to Raffles Place from each sample flat. The lines follow the real railway; the times are illustrative. */
export const SAMPLE_ROUTES: TripRoute[] = [
  {
    ways: [{
      seconds: 3240,
      steps: [
        { kind: "walk", seconds: 420, to: "SEGAR LRT STATION", path: "sdnG{ekxR|BzU" },
        { kind: "wait", seconds: 120 },
        { kind: "train", seconds: 270, from: "SEGAR LRT STATION", to: "BUKIT PANJANG LRT STATION", path: "u`nG_ojxRpEt^`XtLxRdF", line: "BP", stops: 3 },
        { kind: "walk", seconds: 180, to: "BUKIT PANJANG MRT STATION", path: null },
        { kind: "train", seconds: 1500, from: "BUKIT PANJANG MRT STATION", to: "NEWTON MRT STATION", path: "gmlGmzhxRt{@qRnj@sTxr@kGrtAmh@h^ym@l^mtA|Zg{@~Wgv@nMmaAzm@ajA", line: "DT", stops: 10 },
        { kind: "walk", seconds: 180, to: "NEWTON MRT STATION", path: null },
        { kind: "train", seconds: 570, from: "NEWTON MRT STATION", to: "RAFFLES PLACE MRT STATION", path: "qj_GuzwxRtt@bc@hVej@jGqk@~c@af@rw@vE", line: "NS", stops: 5 },
      ],
    }],
  },
  {
    ways: [{
      seconds: 1500,
      steps: [
        { kind: "walk", seconds: 300, to: "SERANGOON MRT STATION", path: "skgGit~xRpObJ" },
        { kind: "wait", seconds: 120 },
        { kind: "train", seconds: 660, from: "SERANGOON MRT STATION", to: "DHOBY GHAUT MRT STATION", path: "a{fGei~xRbeATxs@~HnfAtl@ni@rl@zc@t]`s@dU", line: "NE", stops: 6 },
        { kind: "walk", seconds: 120, to: "DHOBY GHAUT MRT STATION", path: null },
        { kind: "train", seconds: 300, from: "DHOBY GHAUT MRT STATION", to: "RAFFLES PLACE MRT STATION", path: "eu|FinyxR~c@af@rw@vE", line: "NS", stops: 2 },
      ],
    }],
  },
];
