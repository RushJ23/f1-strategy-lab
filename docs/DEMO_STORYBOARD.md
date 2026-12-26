# Demo storyboard: 20-second LinkedIn clip

Rough cut: [media/demo.mp4](media/demo.mp4) (1280x800, 20 s, recorded from the production build served under
`/f1-strategy-lab/`). Story: one famous call, one click, one answer.

| Time | On screen | Caption (lower third) | Notes |
|---|---|---|---|
| 0.0-3.2 s | Famous what-ifs gallery; pointer moves to the "Piastri's second stop at Monza" card and it lifts | Monza 2024: Piastri led, stopped twice, finished 2nd | Open on the gallery, no intro card. The hook is the question. |
| 3.2-7.5 s | Card clicked: Italian GP loads at lap 37, ghost and real car on the same spot, ghost gap +0.000 s | What if he had stayed out? Same race, one stop | Playback starts by itself at 30x. |
| 7.5-12.0 s | Real Piastri pits on lap 38; the orange ghost stays out and pulls ahead; timing tower shows the ghost row at P1 and the gap growing in green | Ghost = real car + the strategy difference | The moment the ghost leaves the real car is the key frame. Hold it. |
| 12.0-17.0 s | Chequered flag; results panel outlined: histogram, "What-if is better", P1.8 -> P1.0, race time -9.0 s | 1,000 simulated races: wins 100%, 9 s faster | Final ghost gap (-9.038 s) equals the panel's race time. |
| 17.0-20.0 s | End card on the app's dark background | STRATEGY LAB / Re-run real F1 races with a different strategy / Validated on real races: median error 1 place / github.com/RushJ23/f1-strategy-lab | Hold 3 s so the URL can be read. |

Overlays: one caption at a time, white on near-black with the red accent border, bottom centre, above the timeline.
No voice-over; the clip must work muted.

For the final cut:
- Record at 60 fps with a screen recorder (the rough cut is assembled from about 10 screenshots per second, so the
  car motion is choppy).
- Zoom to the track and timing tower for 7.5-12 s and to the results panel for 12-17 s.
- Post text suggestion: "Piastri led at Monza, stopped twice and lost to Leclerc's one-stop. I built a simulator to
  ask what would have happened if he had stayed out. It runs in your browser." Add the validation line and the link
  in the first comment.

To re-record the rough cut: build with `VITE_BASE=/f1-strategy-lab/ npm run build`, serve `dist` under
`/f1-strategy-lab/`, open the gallery, click the card. The link is
`#r=2024-16-italian&d=PIA&s=M1.H17&from=37&sc=actual&n=1000&seed=1&play=1`.
