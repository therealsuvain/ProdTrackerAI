# Source notes

The following original/manual-defined facts are based on Nintendo's US NES Golf instruction booklet (NES-GF-USA, copyright 1985):

- The 18-hole course's yards, pars and handicaps.
- The 14 club distance table, including the 1W 306-yard super shot.
- Three A presses for a full shot; two A presses for putting.
- 16 discrete stance directions and the wind display's eight directions / 0–15 MPH range.
- Woods/out-of-bounds, off-screen, pond, water-hazard and bunker rules.

Reference: [Golf NES instruction booklet (US, NES-GF-USA)](https://frameadvance.net/sources/golf-nes-manual-us/). The archived scan is hosted by the Internet Archive and the manual is Nintendo-copyrighted.

Implementation-specific values such as swing meter durations, power curve, wind-to-yard conversion, rough/fringe modifiers, roll ratios, curve magnitudes and green-grain force are not specified in the manual. They are provisional simulation parameters in `src/golf-tuning.ts`, not claims of exact original-ROM behavior.
