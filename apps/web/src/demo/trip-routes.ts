import type { TripRoute } from "@/lib/api";

/** The sample trip to Raffles Place from each sample flat. The lines follow the real railway; the times are illustrative. */
export const SAMPLE_ROUTES: TripRoute[] = [
  {
    ways: [{
      seconds: 1860,
      steps: [
        { kind: "walk", seconds: 660, to: "BISHAN MRT STATION", path: "q`hGixyxRtd@qL" },
        { kind: "wait", seconds: 120 },
        { kind: "train", seconds: 1080, from: "BISHAN MRT STATION", to: "RAFFLES PLACE MRT STATION", path: "{zfG{ezxRdcArSvm@sCdkA|Udp@fc@tt@bc@hVej@jGqk@~c@af@rw@vE", line: "NS", stops: 9 },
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
