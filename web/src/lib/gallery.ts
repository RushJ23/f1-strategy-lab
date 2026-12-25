// Famous strategy calls: each card is a what-if link plus the simulator's answer for exactly that link.
// The numbers live in gallery-results.json, written by `npm run gallery` and checked in gallery.test.ts.

import results from "./gallery-results.json";

export interface GalleryCard {
  id: string;
  race: string;
  title: string;
  /** What happened. */
  story: string;
  /** The call that was made. */
  call: string;
  /** The alternative the link simulates. */
  counterfactual: string;
  /** Share-link state (no leading #). */
  link: string;
}

export interface GalleryResult {
  runs: number;
  pGain: number;
  pLose: number;
  meanPosActual: number;
  meanPosWhatIf: number;
  /** Median paired race-time difference (s), what-if minus real strategy; null if the driver never finishes. */
  timeDelta: number | null;
  realFinish: number | null;
}

const OPTIONS = "sc=actual&n=1000&seed=1";

export const GALLERY: GalleryCard[] = [
  {
    id: "monza-2024-leclerc-two-stop",
    race: "Italy 2024",
    title: "Leclerc's one-stop at Monza",
    story: "Leclerc won from fourth on the grid by stopping once while both McLarens stopped twice.",
    call: "Pit on lap 15, then run the hard tyre 38 laps to the flag.",
    counterfactual: "Leclerc covers the McLarens with a second stop on lap 35.",
    link: `r=2024-16-italian&d=LEC&s=M1.H16.H36&from=34&${OPTIONS}`,
  },
  {
    id: "monza-2024-piastri-one-stop",
    race: "Italy 2024",
    title: "Piastri's second stop at Monza",
    story: "Piastri led, made a second stop on lap 38 and finished second, 2.7 s behind Leclerc.",
    call: "Two stops: laps 16 and 38.",
    counterfactual: "Piastri stays out on the hard tyre he fitted on lap 16.",
    link: `r=2024-16-italian&d=PIA&s=M1.H17&from=37&${OPTIONS}`,
  },
  {
    id: "hungary-2024-norris-second-stop",
    race: "Hungary 2024",
    title: "Norris stops first in Hungary",
    story: "Piastri led his team-mate until the second stops. McLaren stopped Norris two laps earlier and he came out ahead, then handed the win back late in the race.",
    call: "Norris pits on lap 45, Piastri on lap 47.",
    counterfactual: "Norris stops after Piastri, on lap 49.",
    link: `r=2024-13-hungarian&d=NOR&s=M1.H18.M50&from=44&${OPTIONS}`,
  },
  {
    id: "miami-2024-norris-safety-car",
    race: "Miami 2024",
    title: "Norris and the Miami safety car",
    story: "Norris had not stopped when the safety car came out on lap 28. He pitted under it, kept the lead and took his first win.",
    call: "Stay out past the others' stops; pit on lap 29 under the safety car.",
    counterfactual: "Norris stops on lap 24, a lap after Verstappen, before the safety car.",
    link: `r=2024-06-miami&d=NOR&s=M1.H25&from=22&${OPTIONS}`,
  },
  {
    id: "singapore-2023-hamilton-vsc",
    race: "Singapore 2023",
    title: "Mercedes' late stop in Singapore",
    story: "Under a virtual safety car on lap 44 Mercedes fitted fresh mediums to both cars. They caught the leaders at the end; Hamilton finished third.",
    call: "Second stop on lap 44 for new medium tyres.",
    counterfactual: "Hamilton stays out on his hard tyres, as Sainz and Norris ahead of him did.",
    link: `r=2023-15-singapore&d=HAM&s=M1.H21&from=43&${OPTIONS}`,
  },
  {
    id: "hungary-2023-norris-undercut",
    race: "Hungary 2023",
    title: "Norris undercuts Piastri",
    story: "Piastri ran second ahead of Norris. McLaren stopped Norris first, on lap 17, and he came out ahead of his team-mate.",
    call: "Norris pits on lap 17, Piastri on lap 18.",
    counterfactual: "Norris stops after Piastri, on lap 19.",
    link: `r=2023-11-hungarian&d=NOR&s=M1.H20.M45&from=16&${OPTIONS}`,
  },
  {
    id: "saudi-2023-sainz-safety-car",
    race: "Saudi Arabia 2023",
    title: "Sainz stops just before the safety car",
    story: "Sainz pitted under green three laps before a safety car gave the cars around him a cheap stop.",
    call: "Pit on lap 15 under green.",
    counterfactual: "Sainz stays out and stops on lap 18 under the safety car.",
    link: `r=2023-02-saudi-arabian&d=SAI&s=M1.H19&from=14&${OPTIONS}`,
  },
];

export const galleryResult = (id: string): GalleryResult | undefined => (results as Record<string, GalleryResult>)[id];
