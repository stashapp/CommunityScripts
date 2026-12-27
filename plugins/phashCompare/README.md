# PHash Compare

On a scene page with more than one file, shows a small square next to the name of each file after the primary one, showing how close its perceptual hash (PHash) is to the primary file's:

| Colour | Meaning |
|--------|---------|
| Green | Identical PHash |
| Yellow | Hamming distance ≤ 4 |
| Orange | Hamming distance ≤ 8 |
| Red | Hamming distance > 8 |
| Dashed outline | One of the files has no PHash yet (run the Generate task with Phashes enabled) |

Hover over a square to see the exact distance.

The thresholds can be changed with the `CLOSE` and `NEAR` constants at the top of `phashCompare.js`.
