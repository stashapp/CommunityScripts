# Scene Merge Compare

Adds a summary to the first step of the scene merge dialog, comparing every file of the source scenes with the destination scene's primary file:

- **Max PHash distance**: the largest hamming distance between a source file's PHash and the destination primary file's, with the file it belongs to. The square uses the same colours as the PHash Compare plugin:

  | Colour | Meaning |
  |--------|---------|
  | Green | Identical PHash |
  | Yellow | Hamming distance ≤ 4 |
  | Orange | Hamming distance ≤ 8 |
  | Red | Hamming distance > 8 |

  Source files without a PHash are skipped and counted.
- **Max length difference**: the source file whose duration differs most from the destination primary file's, as a signed difference (negative if the source file is shorter).

The summary updates when you change the source or destination scenes or swap them.

The PHash thresholds can be changed with the `CLOSE` and `NEAR` constants at the top of `sceneMergeCompare.js`.
